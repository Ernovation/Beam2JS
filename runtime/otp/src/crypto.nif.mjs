export function nif(runtime) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('crypto NIF requires Web Crypto in a secure context');
  const contexts = new WeakSet();

  function badarg(rt) { rt.raiseError(rt.atom('badarg')); }
  function result(rt, value) { return {type: 'return', value}; }
  function asyncResult(rt, operation) {
    return {type: 'async', run: () => Promise.resolve().then(operation).catch(error => {
      if (error?.reason !== undefined) throw error;
      return badarg(rt);
    })};
  }
  function atomName(rt, term) {
    if (!rt.isType('is_atom', term)) badarg(rt);
    return Symbol.keyFor(term);
  }
  function bytes(rt, term) {
    if (!rt.isBitstring(term) || rt.bitstringSize(term) % 8 !== 0) badarg(rt);
    return new Uint8Array(rt.bitstringBytes(term));
  }
  function binary(rt, value) {
    return rt.bitstring(new Uint8Array(value), value.length * 8);
  }
  function concatenate(parts) {
    const length = parts.reduce((total, part) => total + part.length, 0);
    const joined = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { joined.set(part, offset); offset += part.length; }
    return joined;
  }
  function hashName(rt, term) {
    const name = atomName(rt, term).toLowerCase();
    const aliases = {sha: 'SHA-1', sha1: 'SHA-1', sha224: 'SHA-224', sha256: 'SHA-256',
      sha384: 'SHA-384', sha512: 'SHA-512'};
    const algorithm = aliases[name];
    if (!algorithm) badarg(rt);
    return algorithm;
  }
  function cipherSpec(rt, term, key) {
    const match = /^aes_(128|192|256)_(cbc|ctr|gcm)$/.exec(atomName(rt, term));
    if (!match || Number(match[1]) !== key.length * 8) badarg(rt);
    return {name: `AES-${match[2].toUpperCase()}`, mode: match[2].toUpperCase()};
  }
  function digest(rt, hash, input, length) {
    return asyncResult(rt, async () => {
      const output = new Uint8Array(await subtle.digest(hashName(rt, hash), input));
      if (length === undefined) return binary(rt, output);
      if (typeof length !== 'bigint' || length < 0n || length > BigInt(output.length * 8)) badarg(rt);
      return rt.bitstring(output, Number(length));
    });
  }
  function randomBytes(rt, length) {
    if (typeof length !== 'bigint' || length < 0n || length > 0x7fffffffn) badarg(rt);
    const output = new Uint8Array(Number(length));
    for (let offset = 0; offset < output.length; offset += 65536) {
      globalThis.crypto.getRandomValues(output.subarray(offset, Math.min(offset + 65536, output.length)));
    }
    return binary(rt, output);
  }

  return [
    {name: 'hash', arity: 2, run: (rt, args) => digest(rt, rt.read(args, 0), bytes(rt, rt.read(args, 1)))},
    {name: 'hash', arity: 3, run: (rt, args) => digest(rt, rt.read(args, 0), bytes(rt, rt.read(args, 1)), rt.read(args, 2))},
    {name: 'hash_init', arity: 1, run: (rt, args) => {
      const context = {algorithm: hashName(rt, rt.read(args, 0)), chunks: [], finalized: false};
      contexts.add(context);
      return result(rt, rt.hostHandle(context));
    }},
    {name: 'hash_update', arity: 2, run: (rt, args) => {
      const context = rt.hostValue(rt.read(args, 0));
      if (!context || !contexts.has(context) || context.finalized) badarg(rt);
      context.chunks.push(bytes(rt, rt.read(args, 1)));
      return result(rt, rt.hostHandle(context));
    }},
    {name: 'hash_final', arity: 1, run: (rt, args) => {
      const context = rt.hostValue(rt.read(args, 0));
      if (!context || !contexts.has(context) || context.finalized) badarg(rt);
      context.finalized = true;
      contexts.delete(context);
      return asyncResult(rt, async () => binary(rt, new Uint8Array(
        await subtle.digest(context.algorithm, concatenate(context.chunks)))));
    }},
    {name: 'mac', arity: 4, run: (rt, args) => {
      if (atomName(rt, rt.read(args, 0)).toLowerCase() !== 'hmac') badarg(rt);
      const algorithm = hashName(rt, rt.read(args, 1));
      const key = bytes(rt, rt.read(args, 2));
      const data = bytes(rt, rt.read(args, 3));
      return asyncResult(rt, async () => {
        const imported = await subtle.importKey('raw', key, {name: 'HMAC', hash: algorithm}, false, ['sign']);
        return binary(rt, new Uint8Array(await subtle.sign('HMAC', imported, data)));
      });
    }},
    {name: 'strong_rand_bytes', arity: 1, run: (rt, args) =>
      result(rt, randomBytes(rt, rt.read(args, 0)))},
    {name: 'crypto_one_time', arity: 5, run: (rt, args) => {
      const spec = cipherSpec(rt, rt.read(args, 0), bytes(rt, rt.read(args, 1)));
      const key = bytes(rt, rt.read(args, 1));
      const iv = bytes(rt, rt.read(args, 2));
      const data = bytes(rt, rt.read(args, 3));
      const encrypt = rt.read(args, 4);
      if (!rt.isType('is_boolean', encrypt)) badarg(rt);
      const operation = encrypt === rt.atom('true') ? 'encrypt' : 'decrypt';
      const algorithm = spec.mode === 'CTR'
        ? {name: spec.name, counter: iv, length: 128}
        : {name: spec.name, iv};
      return asyncResult(rt, async () => {
        const imported = await subtle.importKey('raw', key, spec.name, false, [operation]);
        const output = await subtle[operation](algorithm, imported, data);
        return binary(rt, new Uint8Array(output));
      });
    }},
  ];
}
