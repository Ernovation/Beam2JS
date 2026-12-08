import {defineNativeModule} from '../native-module.mjs';
import * as term from '../term.mjs';
import * as fileSystem from '../file_system.mjs';
const {BITSTRING, TUPLE, is, isAtom, listToArray, arrayToList, charlist, charlistText, binary} = term;
const {states, badarg, error, ok, asyncIO, state, integer, text, url, request, json, readFile, readFileBytes, handle, buffer, take, read, info, metadata, stat, overlayKey, parentKey, overlayEntry, now, overlayInfo, pathType, parentIsDirectory, overlayChildren, openWritable, writeAt, modulePath, loaderRead, makeMemoryDirectory} = fileSystem;

const implementation = defineNativeModule('prim_file', def => {
  const prim = def;
  prim('on_load', 0, rt => rt.atom('ok'));
  prim('internal_name2native', 1, (rt, [name]) => binary(rt, new TextEncoder().encode(text(rt, name) + '\0')));
  for (const name of ['internal_native2name', 'internal_normalize_utf8']) {
    prim(name, 1, (rt, [name]) => charlist(rt, text(rt, name)));
  }
  prim('is_translatable', 1, (rt, [name]) => { text(rt, name); return rt.atom('true'); });
  prim('get_cwd_nif', 0, rt => ok(rt, binary(rt, new TextEncoder().encode(state(rt).cwd))));
  prim('get_device_cwd_nif', 1, rt => error(rt, 'enotsup'));
  prim('set_cwd_nif', 1, (rt, [name]) => {
    const path = url(rt, name);
    return asyncIO(async () => {
      const result = await stat(rt, path);
      if (rt.tupleElement(result, 1) === rt.atom('error')) return result;
      if (rt.tupleElement(result, 3) !== rt.atom('directory')) return error(rt, 'enotdir');
      state(rt).cwd = path.endsWith('/') ? path : path + '/';
      return rt.atom('ok');
    });
  });
  prim('read_file_nif', 1, (rt, [name]) => {
    const path = url(rt, name);
    return asyncIO(() => readFile(rt, path));
  });
  prim('open_nif', 2, (rt, [name, modes]) => {
    const path = url(rt, name), flags = listToArray(modes);
    if (!flags) badarg(rt);
    if (flags.some(flag => [rt.atom('write'), rt.atom('append'), rt.atom('exclusive')].includes(flag))) {
      return asyncIO(() => openWritable(rt, path, flags));
    }
    const entry = overlayEntry(rt, path);
    if (entry?.type === 'regular') {
      const ref = rt.makeRef();
      state(rt).handles.set(ref, {get bytes() { return entry.bytes; }, position: 0, entry, readable: true});
      return ok(rt, ref);
    }
    return asyncIO(async () => {
      const result = await readFile(rt, path);
      if (rt.tupleElement(result, 1) === rt.atom('error')) return result;
      const ref = rt.makeRef(), bytes = rt.bitstringBytes(rt.tupleElement(result, 2));
      state(rt).handles.set(ref, {bytes, position: 0});
      return ok(rt, ref);
    });
  });
  for (const name of ['close_nif', 'delayed_close_nif']) prim(name, 1, (rt, [ref]) => {
    handle(rt, ref);
    state(rt).handles.delete(ref);
    return rt.atom('ok');
  });
  prim('read_nif', 2, (rt, [ref, size]) => read(rt, ref, null, size, true));
  prim('pread_nif', 3, (rt, [ref, offset, size]) => read(rt, ref, offset, size, false));
  prim('seek_nif', 3, (rt, [ref, mark, offset]) => {
    const value = handle(rt, ref);
    if (typeof offset !== 'bigint') badarg(rt);
    const base = mark === rt.atom('bof') ? 0 : mark === rt.atom('cur') ? value.position :
      mark === rt.atom('eof') ? value.bytes.length : badarg(rt);
    const position = BigInt(base) + offset;
    if (position < 0n || position > BigInt(Number.MAX_SAFE_INTEGER)) return error(rt, 'einval');
    value.position = Number(position);
    return ok(rt, position);
  });
  prim('read_info_nif', 2, (rt, [name]) => {
    const path = url(rt, name);
    return asyncIO(() => stat(rt, path));
  });
  prim('read_handle_info_nif', 1, (rt, [ref]) => info(rt, handle(rt, ref).bytes.length));
  prim('write_nif', 2, (rt, [ref, data]) => {
    const value = handle(rt, ref);
    const end = writeAt(rt, value, value.position, data);
    if (typeof end !== 'number') return end;
    value.position = end;
    return rt.atom('ok');
  });
  prim('pwrite_nif', 3, (rt, [ref, offset, data]) => {
    const end = writeAt(rt, handle(rt, ref), integer(rt, offset), data);
    return typeof end === 'number' ? rt.atom('ok') : end;
  });
  prim('truncate_nif', 1, (rt, [ref]) => {
    const value = handle(rt, ref);
    if (!value.writable) return error(rt, 'ebadf');
    value.entry.bytes = value.entry.bytes.slice(0, value.position);
    return rt.atom('ok');
  });
  prim('allocate_nif', 3, rt => error(rt, 'enotsup'));
  prim('make_dir_nif', 1, (rt, [name]) => {
    const path = url(rt, name);
    return asyncIO(async () => {
      if (await pathType(rt, path) !== null) return error(rt, 'eexist');
      if (!await parentIsDirectory(rt, path)) return error(rt, 'enoent');
      state(rt).overlay.set(overlayKey(path), {type: 'directory', mtime: now()});
      return rt.atom('ok');
    });
  });
  for (const [name, type] of [['del_file_nif', 'regular'], ['del_dir_nif', 'directory']]) {
    prim(name, 1, (rt, [file]) => {
      const path = url(rt, file);
      return asyncIO(async () => {
        const entry = overlayEntry(rt, path);
        if (!entry) return error(rt, await pathType(rt, path) === null ? 'enoent' : 'erofs');
        if (entry.type !== type) return error(rt, type === 'regular' ? 'eperm' : 'enotdir');
        if (type === 'directory' && overlayChildren(rt, path).length) return error(rt, 'eexist');
        state(rt).overlay.delete(overlayKey(path));
        return rt.atom('ok');
      });
    });
  }
  prim('rename_nif', 2, (rt, [source, destination]) => {
    const from = overlayKey(url(rt, source)), to = overlayKey(url(rt, destination));
    return asyncIO(async () => {
      const overlay = state(rt).overlay;
      if (!overlay.has(from)) return error(rt, await pathType(rt, from) === null ? 'enoent' : 'erofs');
      if (!await parentIsDirectory(rt, to)) return error(rt, 'enoent');
      const target = overlay.get(to);
      if (target?.type === 'directory' && overlayChildren(rt, to).length) return error(rt, 'eexist');
      for (const key of [...overlay.keys()]) {
        if (key === from || key.startsWith(from + '/')) {
          const entry = overlay.get(key);
          overlay.delete(key);
          overlay.set(to + key.slice(from.length), entry);
        }
      }
      return rt.atom('ok');
    });
  });
  for (const [name, arity] of [['set_permissions_nif', 2], ['set_owner_nif', 3], ['set_time_nif', 4]]) {
    prim(name, arity, (rt, [file]) => {
      const path = url(rt, file);
      return overlayEntry(rt, path) ? rt.atom('ok') : error(rt, 'erofs');
    });
  }
  for (const [name, arity] of [['make_hard_link_nif', 2], ['make_soft_link_nif', 2]]) {
    prim(name, arity, rt => error(rt, 'enotsup'));
  }
  prim('list_dir_nif', 1, (rt, [name]) => {
    const path = url(rt, name);
    return asyncIO(async () => {
      const entry = overlayEntry(rt, path);
      if (entry?.type === 'regular') return error(rt, 'enotdir');
      const children = overlayChildren(rt, path).map(child => decodeURIComponent(child.slice(child.lastIndexOf('/') + 1)));
      const result = entry ? {value: []} : await metadata(rt, path, 'list');
      if (result.reason) return error(rt, result.reason);
      if (!Array.isArray(result.value) || result.value.some(name => typeof name !== 'string')) return error(rt, 'eio');
      const names = [...new Set([...result.value, ...children])];
      return ok(rt, arrayToList(rt, names.map(name => binary(rt, new TextEncoder().encode(name)))));
    });
  });
  for (const [name, arity] of [['read_link_nif', 1], ['get_handle_nif', 1],
    ['file_desc_to_ref_nif', 1], ['altname_nif', 1]]) {
    prim(name, arity, rt => error(rt, 'enotsup'));
  }
  prim('ipread_s32bu_p32bu_nif', 3, (rt, [ref, offset, maxSize]) => {
    const header = read(rt, ref, offset, 8n, false);
    if (header === rt.atom('eof')) return header;
    const data = rt.bitstringBytes(rt.tupleElement(header, 2));
    if (data.length < 8) return rt.atom('eof');
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const size = view.getInt32(0), pointer = view.getUint32(4);
    if (size < 0 || size > integer(rt, maxSize)) return error(rt, 'einval');
    const result = read(rt, ref, BigInt(pointer), BigInt(size), false);
    return rt.tuple([rt.atom('ok'), BigInt(size), BigInt(pointer),
      result === rt.atom('eof') ? result : rt.tupleElement(result, 2)]);
  });
  for (const [name, arity] of [['sync_nif', 2], ['advise_nif', 4]]) prim(name, arity, (rt, [ref]) => {
    handle(rt, ref); return rt.atom('ok');
  });

});

export const module = implementation.module;
export const bifs = implementation.bifs;
export const nif = implementation.nif;
