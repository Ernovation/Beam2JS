export function nif(runtime) {
  return httpFunctions(runtime);
}

export function httpFunctions(runtime) {
  const requests = new Map();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  const encoder = new TextEncoder();

  function result(rt, value = rt.atom('ok')) {
    return {type: 'return', value};
  }

  function binary(rt, value) {
    const bytes = encoder.encode(value);
    return rt.bitstring(bytes, bytes.length * 8);
  }

  function text(rt, term) {
    if (!rt.isBitstring(term) || rt.bitstringSize(term) % 8 !== 0) badarg(rt);
    return decoder.decode(rt.bitstringBytes(term));
  }

  function list(rt, term) {
    const values = [];
    while (rt.isType('is_nonempty_list', term)) {
      values.push(rt.listHead(term));
      term = rt.listTail(term);
    }
    if (term !== rt.nil()) badarg(rt);
    return values;
  }

  function listTerm(rt, values) {
    let tail = rt.nil();
    for (let index = values.length - 1; index >= 0; index--) {
      tail = rt.cons(values[index], tail);
    }
    return tail;
  }

  function badarg(rt) {
    rt.raiseError(rt.atom('badarg'));
  }

  function atomName(rt, term) {
    if (!rt.isType('is_atom', term)) badarg(rt);
    return Symbol.keyFor(term);
  }

  function string(rt, term) {
    if (rt.isType('is_binary', term)) return text(rt, term);
    let value = '';
    while (rt.isType('is_nonempty_list', term)) {
      const codepoint = rt.listHead(term);
      if (typeof codepoint !== 'bigint' || codepoint < 0n || codepoint > 0x10ffffn ||
          codepoint >= 0xd800n && codepoint <= 0xdfffn) badarg(rt);
      value += String.fromCodePoint(Number(codepoint));
      term = rt.listTail(term);
    }
    if (term !== rt.nil()) badarg(rt);
    return value;
  }

  function characters(rt, value) {
    return listTerm(rt, Array.from(value, character =>
      BigInt(character.codePointAt(0))));
  }

  function iodata(rt, term) {
    const stack = [term];
    const chunks = [];
    let length = 0;
    while (stack.length) {
      const current = stack.pop();
      if (rt.isType('is_binary', current)) {
        const bytes = rt.bitstringBytes(current);
        chunks.push(bytes);
        length += bytes.length;
      } else if (rt.isType('is_integer', current)) {
        if (current < 0n || current > 255n) badarg(rt);
        chunks.push(Uint8Array.of(Number(current)));
        length++;
      } else if (rt.isType('is_nonempty_list', current)) {
        stack.push(rt.listTail(current), rt.listHead(current));
      } else if (current !== rt.nil()) {
        badarg(rt);
      }
    }
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    return output;
  }

  function optionMap(rt, term) {
    const options = new Map();
    for (const option of list(rt, term)) {
      if (!rt.isType('is_tuple', option) || rt.tupleSize(option) !== 2) badarg(rt);
      const name = atomName(rt, rt.tupleElement(option, 1));
      if (options.has(name)) badarg(rt);
      options.set(name, rt.tupleElement(option, 2));
    }
    return options;
  }

  function errorTerm(rt, reason) {
    return rt.tuple([rt.atom('error'), reason]);
  }

  function unsupportedOption(rt, name) {
    return errorTerm(rt, rt.tuple([rt.atom('unsupported_option'), rt.atom(name)]));
  }

  function parseRequestOptions(rt, httpOptionsTerm, optionsTerm) {
    const httpOptions = optionMap(rt, httpOptionsTerm);
    const options = optionMap(rt, optionsTerm);
    const allowedHttp = new Set(['timeout', 'autoredirect']);
    const allowed = new Set(['sync', 'body_format']);
    for (const name of httpOptions.keys()) {
      if (!allowedHttp.has(name)) return {error: unsupportedOption(rt, name)};
    }
    for (const name of options.keys()) {
      if (!allowed.has(name)) return {error: unsupportedOption(rt, name)};
    }

    let timeout;
    if (httpOptions.has('timeout')) {
      const value = httpOptions.get('timeout');
      if (value === rt.atom('infinity')) {
        timeout = undefined;
      } else if (typeof value === 'bigint' && value >= 0n) {
        timeout = value;
      } else {
        badarg(rt);
      }
    }

    let autoRedirect = true;
    if (httpOptions.has('autoredirect')) {
      const value = httpOptions.get('autoredirect');
      if (!rt.isType('is_boolean', value)) badarg(rt);
      autoRedirect = value === rt.atom('true');
    }

    let sync = true;
    if (options.has('sync')) {
      const value = options.get('sync');
      if (!rt.isType('is_boolean', value)) badarg(rt);
      sync = value === rt.atom('true');
    }

    let bodyFormat = 'string';
    if (options.has('body_format')) {
      bodyFormat = atomName(rt, options.get('body_format'));
      if (bodyFormat !== 'string' && bodyFormat !== 'binary') badarg(rt);
    }

    return {timeout, autoRedirect, sync, bodyFormat};
  }

  function normalizeRequest(rt, methodTerm, requestTerm) {
    const methodName = atomName(rt, methodTerm);
    const methods = new Set(['get', 'head', 'post', 'put', 'patch', 'delete', 'options', 'trace']);
    if (!methods.has(methodName)) badarg(rt);
    if (methodName === 'trace') {
      return {error: errorTerm(rt, rt.tuple([rt.atom('unsupported_method'), rt.atom('trace')]))};
    }

    let urlTerm = requestTerm;
    let headerTerms = rt.nil();
    let contentType;
    let body;
    let hasBody = false;
    if (rt.isType('is_tuple', requestTerm)) {
      const size = rt.tupleSize(requestTerm);
      if (size !== 2 && size !== 4) badarg(rt);
      urlTerm = rt.tupleElement(requestTerm, 1);
      headerTerms = rt.tupleElement(requestTerm, 2);
      if (size === 4) {
        contentType = string(rt, rt.tupleElement(requestTerm, 3));
        body = iodata(rt, rt.tupleElement(requestTerm, 4));
        hasBody = true;
      }
    }

    const url = string(rt, urlTerm);
    let parsed;
    try {
      parsed = globalThis.location?.href
        ? new URL(url, globalThis.location.href)
        : new URL(url);
    } catch {
      badarg(rt);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') badarg(rt);

    const headers = [];
    for (const header of list(rt, headerTerms)) {
      if (!rt.isType('is_tuple', header) || rt.tupleSize(header) !== 2) badarg(rt);
      headers.push([
        string(rt, rt.tupleElement(header, 1)),
        string(rt, rt.tupleElement(header, 2)),
      ]);
    }
    if (contentType !== undefined &&
        !headers.some(([name]) => name.toLowerCase() === 'content-type')) {
      headers.push(['content-type', contentType]);
    }
    if (hasBody && (methodName === 'get' || methodName === 'head')) badarg(rt);

    return {
      url,
      method: methodName.toUpperCase(),
      headers,
      body: hasBody ? body : undefined,
    };
  }

  function responseTerm(rt, response, bytes, bodyFormat) {
    const status = response.status;
    if (!Number.isInteger(status) || status < 0) throw new TypeError('invalid Fetch response status');
    const statusLine = rt.tuple([
      characters(rt, 'HTTP/1.1'),
      BigInt(status),
      characters(rt, response.statusText ?? ''),
    ]);
    const headers = [];
    for (const [name, value] of response.headers.entries()) {
      headers.push(rt.tuple([characters(rt, name), characters(rt, value)]));
    }
    const body = bodyFormat === 'binary'
      ? rt.bitstring(bytes, bytes.length * 8)
      : listTerm(rt, Array.from(bytes, byte => BigInt(byte)));
    return rt.tuple([statusLine, listTerm(rt, headers), body]);
  }

  function requestFailure(rt, error, signal) {
    if (signal?.aborted || error?.name === 'AbortError') {
      return errorTerm(rt, rt.atom('timeout'));
    }
    const message = error instanceof Error ? error.message : String(error);
    return errorTerm(rt, rt.tuple([
      rt.atom('failed_connect'),
      binary(rt, message),
    ]));
  }

  function abortAfter(controller, timeout) {
    let remaining = timeout;
    let timer;
    const schedule = () => {
      const delay = remaining > 2147483647n ? 2147483647 : Number(remaining);
      timer = globalThis.setTimeout(() => {
        remaining -= BigInt(delay);
        if (remaining > 0n) schedule();
        else controller.abort();
      }, delay);
    };
    schedule();
    return () => globalThis.clearTimeout(timer);
  }

  async function performRequest(rt, request, options, controller) {
    if (typeof globalThis.fetch !== 'function') {
      return {error: errorTerm(rt, rt.atom('fetch_unavailable'))};
    }
    if (options.timeout !== undefined && !controller) {
      return {error: errorTerm(rt, rt.atom('timeout_unsupported'))};
    }

    const stopTimer = options.timeout === undefined
      ? () => {}
      : abortAfter(controller, options.timeout);
    try {
      const init = {
        method: request.method,
        headers: request.headers,
        redirect: options.autoRedirect ? 'follow' : 'manual',
      };
      if (controller) init.signal = controller.signal;
      if (request.body !== undefined) init.body = request.body;
      const response = await globalThis.fetch(request.url, init);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {response: responseTerm(rt, response, bytes,
        options.sync ? options.bodyFormat : 'binary')};
    } catch (error) {
      return {error: requestFailure(rt, error, controller?.signal)};
    } finally {
      stopTimer();
    }
  }

  function request(rt, args, pid, arity) {
    let methodTerm;
    let requestTerm;
    let httpOptionsTerm = rt.nil();
    let optionsTerm = rt.nil();
    if (arity === 1) {
      methodTerm = rt.atom('get');
      requestTerm = rt.read(args, 0);
    } else {
      methodTerm = rt.read(args, 0);
      requestTerm = rt.read(args, 1);
      httpOptionsTerm = rt.read(args, 2);
      if (arity === 4) optionsTerm = rt.read(args, 3);
    }

    const normalized = normalizeRequest(rt, methodTerm, requestTerm);
    if (normalized.error) return result(rt, normalized.error);
    const options = parseRequestOptions(rt, httpOptionsTerm, optionsTerm);
    if (options.error) return result(rt, options.error);

    const controller = typeof globalThis.AbortController === 'function'
      ? new AbortController()
      : undefined;
    if (!options.sync) {
      const requestId = rt.makeRef();
      let detach;
      try {
        detach = runtime.onProcessExit(pid, () => {
          const entry = requests.get(requestId);
          if (!entry) return;
          requests.delete(requestId);
          controller?.abort();
        });
      } catch (error) {
        if (error?.reason === rt.atom('badarg')) {
          return result(rt, errorTerm(rt, rt.atom('scheduled_process_required')));
        }
        throw error;
      }
      const entry = {pid, controller, detach};
      requests.set(requestId, entry);
      const finish = outcome => {
        if (requests.get(requestId) !== entry) return;
        requests.delete(requestId);
        detach();
        if (runtime.isProcessAlive(pid)) {
          const message = rt.tuple([
            rt.atom('http'),
            rt.tuple([requestId, outcome.error ?? outcome.response]),
          ]);
          runtime.sendMessage(runtime.processHandle(pid), message);
        }
      };
      void performRequest(rt, normalized, {...options, sync: false}, controller)
        .then(finish, error => finish({error: requestFailure(rt, error, controller?.signal)}));
      return result(rt, rt.tuple([rt.atom('ok'), requestId]));
    }

    return {
      type: 'async',
      run: async () => {
        const outcome = await performRequest(rt, normalized, options, controller);
        return outcome.error
          ? outcome.error
          : rt.tuple([rt.atom('ok'), outcome.response]);
      },
    };
  }

  function cancelRequest(rt, args, pid) {
    const requestId = rt.read(args, 0);
    const entry = requests.get(requestId);
    if (!entry || entry.pid !== pid) return result(rt, errorTerm(rt, rt.atom('not_found')));
    requests.delete(requestId);
    entry.detach();
    entry.controller?.abort();
    return result(rt);
  }

  return [
    {name: 'request', arity: 1, exported: true,
      run: (rt, args, state, budget, pid) => request(rt, args, pid, 1)},
    {name: 'request', arity: 3, exported: true,
      run: (rt, args, state, budget, pid) => request(rt, args, pid, 3)},
    {name: 'request', arity: 4, exported: true,
      run: (rt, args, state, budget, pid) => request(rt, args, pid, 4)},
    {name: 'cancel_request', arity: 1, exported: true,
      run: (rt, args, state, budget, pid) => cancelRequest(rt, args, pid)},
  ];
}
