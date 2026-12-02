export function nif(runtime, _loadInfo) {
  return domFunctions(runtime, globalThis.document);
}

// Exported separately so adapter tests and non-browser hosts can provide a
// document-shaped object without constructing a browser window.
export function domFunctions(runtime, document) {
  const elements = new WeakSet();
  const subscriptions = new Map();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  const encoder = new TextEncoder();

  function text(term) {
    if (!runtime.isBitstring(term) || runtime.bitstringSize(term) % 8 !== 0) {
      throw new TypeError('DOM text must be a UTF-8 binary');
    }
    return decoder.decode(runtime.bitstringBytes(term));
  }

  function binary(value) {
    if (typeof value !== 'string') throw new TypeError('DOM binary value must be a string');
    const bytes = encoder.encode(value);
    return runtime.bitstring(bytes, bytes.length * 8);
  }

  function element(rt, handle) {
    const value = rt.hostValue(handle);
    if (!value || (typeof value !== 'object' && typeof value !== 'function') ||
        !elements.has(value)) {
      throw new TypeError('element was not obtained from this DOM adapter');
    }
    return value;
  }

  function root(rt, handle) {
    return handle === undefined ? document : element(rt, handle);
  }

  function bool(rt, value) {
    return rt.atom(value ? 'true' : 'false');
  }

  function result(rt, value = rt.atom('ok')) {
    return {type: 'return', value};
  }

  function handle(rt, value) {
    if (value === null || value === undefined) return rt.atom('undefined');
    elements.add(value);
    return rt.hostHandle(value);
  }

  function list(rt, term) {
    const values = [];
    while (rt.isType('is_nonempty_list', term)) {
      values.push(rt.listHead(term));
      term = rt.listTail(term);
    }
    if (term !== rt.nil()) throw new TypeError('DOM options must be a proper list');
    return values;
  }

  function listTerm(rt, values) {
    let result = rt.nil();
    for (let index = values.length - 1; index >= 0; index--) {
      result = rt.cons(values[index], result);
    }
    return result;
  }

  // Converts a readable DOM property to an Erlang term. Objects are opaque
  // handles, while null and unsupported values use the explicit undefined atom.
  function propertyTerm(rt, value) {
    switch (typeof value) {
      case 'string': return binary(value);
      case 'boolean': return bool(rt, value);
      case 'bigint': return value;
      case 'number':
        if (Number.isInteger(value)) return BigInt(value);
        return Number.isFinite(value) ? rt.float(value) : rt.atom('undefined');
      case 'object':
        return value === null ? rt.atom('undefined') : handle(rt, value);
      default: return rt.atom('undefined');
    }
  }

  function propertyValue(rt, term) {
    if (rt.isType('is_binary', term)) return text(term);
    if (rt.isType('is_boolean', term)) return term === rt.atom('true');
    if (rt.isType('is_integer', term)) return term;
    if (rt.isType('is_float', term)) return rt.floatValue(term);
    if (rt.isType('is_atom', term) && term === rt.atom('undefined')) return undefined;
    throw new TypeError('DOM property value must be a binary, boolean, or number');
  }

  function eventMap(rt, event) {
    const entries = [];
    const targetId = event.target?.id;
    if (typeof targetId === 'string' && targetId !== '') {
      entries.push([rt.atom('target_id'), binary(targetId)]);
    }
    for (const name in event) {
      let value;
      try {
        value = event[name];
      } catch {
        continue;
      }
      const term = propertyTerm(rt, value);
      if (term !== rt.atom('undefined')) entries.push([rt.atom(name), term]);
    }
    return rt.map(entries);
  }

  function query(rt, target, selector) {
    const found = target?.querySelector(selector);
    return result(rt, handle(rt, found));
  }

  function addClass(rt, args, action) {
    const found = element(rt, rt.read(args, 0));
    const name = text(rt.read(args, 1));
    if (!found.classList) return result(rt, rt.atom('unsupported'));
    action(found.classList, name);
    return result(rt);
  }

  function style(rt, args, write) {
    const found = element(rt, rt.read(args, 0));
    const name = text(rt.read(args, 1));
    if (!found.style) return result(rt, rt.atom('undefined'));
    if (write) {
      found.style.setProperty(name, text(rt.read(args, 2)));
      return result(rt);
    }
    return result(rt, binary(found.style.getPropertyValue(name)));
  }

  return [
    {
      name: 'element_by_id', arity: 1, exported: true,
      run: (rt, args) => {
        const id = text(rt.read(args, 0));
        const found = document.getElementById(id);
        if (found === null) throw new Error(`DOM element not found: ${id}`);
        return result(rt, handle(rt, found));
      },
    },
    {
      name: 'query', arity: 1, exported: true,
      run: (rt, args) => query(rt, document, text(rt.read(args, 0))),
    },
    {
      name: 'query', arity: 2, exported: true,
      run: (rt, args) => query(rt, element(rt, rt.read(args, 0)), text(rt.read(args, 1))),
    },
    {
      name: 'query_all', arity: 1, exported: true,
      run: (rt, args) => {
        const found = document.querySelectorAll(text(rt.read(args, 0)));
        return result(rt, listTerm(rt, Array.from(found, item => handle(rt, item))));
      },
    },
    {
      name: 'create', arity: 1, exported: true,
      run: (rt, args) => {
        const tag = text(rt.read(args, 0));
        if (typeof document.createElement !== 'function') return result(rt, rt.atom('unsupported'));
        return result(rt, handle(rt, document.createElement(tag)));
      },
    },
    {
      name: 'append', arity: 2, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        const child = element(rt, rt.read(args, 1));
        if (typeof found.appendChild !== 'function') return result(rt, rt.atom('unsupported'));
        found.appendChild(child);
        return result(rt);
      },
    },
    {
      name: 'append_text', arity: 2, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        found.append(text(rt.read(args, 1)));
        return result(rt);
      },
    },
    {
      name: 'remove', arity: 1, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        if (typeof found.remove !== 'function') return result(rt, rt.atom('unsupported'));
        found.remove();
        return result(rt);
      },
    },
    {
      name: 'clear', arity: 1, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        if (typeof found.replaceChildren === 'function') found.replaceChildren();
        else found.textContent = '';
        return result(rt);
      },
    },
    {
      name: 'parent', arity: 1, exported: true,
      run: (rt, args) => result(rt, handle(rt, element(rt, rt.read(args, 0)).parentElement)),
    },
    {
      name: 'children', arity: 1, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        return result(rt, listTerm(rt, Array.from(found.children ?? [], child => handle(rt, child))));
      },
    },
    {
      name: 'read_text', arity: 1, exported: true,
      run: (rt, args) => result(rt, binary(element(rt, rt.read(args, 0)).textContent ?? '')),
    },
    {
      name: 'set_text', arity: 2, exported: true,
      run: (rt, args) => {
        element(rt, rt.read(args, 0)).textContent = text(rt.read(args, 1));
        return result(rt);
      },
    },
    {
      name: 'read_value', arity: 1, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        return result(rt, 'value' in found ? binary(found.value ?? '') : rt.atom('undefined'));
      },
    },
    {
      name: 'set_value', arity: 2, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        found.value = text(rt.read(args, 1));
        return result(rt);
      },
    },
    {
      name: 'get_attribute', arity: 2, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        const name = text(rt.read(args, 1));
        if (typeof found.getAttribute !== 'function') return result(rt, rt.atom('undefined'));
        const value = found.getAttribute(name);
        return result(rt, value === null ? rt.atom('undefined') : binary(value));
      },
    },
    {
      name: 'set_attribute', arity: 3, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        found.setAttribute(text(rt.read(args, 1)), text(rt.read(args, 2)));
        return result(rt);
      },
    },
    {
      name: 'remove_attribute', arity: 2, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        found.removeAttribute(text(rt.read(args, 1)));
        return result(rt);
      },
    },
    {
      name: 'has_attribute', arity: 2, exported: true,
      run: (rt, args) => result(rt, bool(rt, element(rt, rt.read(args, 0))
        .hasAttribute(text(rt.read(args, 1))))),
    },
    {
      name: 'add_class', arity: 2, exported: true,
      run: (rt, args) => addClass(rt, args, (classes, name) => classes.add(name)),
    },
    {
      name: 'remove_class', arity: 2, exported: true,
      run: (rt, args) => addClass(rt, args, (classes, name) => classes.remove(name)),
    },
    {
      name: 'toggle_class', arity: 2, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        const name = text(rt.read(args, 1));
        return result(rt, bool(rt, found.classList?.toggle(name) ?? false));
      },
    },
    {
      name: 'has_class', arity: 2, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        return result(rt, bool(rt, found.classList?.contains(text(rt.read(args, 1))) ?? false));
      },
    },
    {
      name: 'set_style', arity: 3, exported: true,
      run: (rt, args) => style(rt, args, true),
    },
    {
      name: 'get_style', arity: 2, exported: true,
      run: (rt, args) => style(rt, args, false),
    },
    {
      name: 'set_property', arity: 3, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        found[text(rt.read(args, 1))] = propertyValue(rt, rt.read(args, 2));
        return result(rt);
      },
    },
    {
      name: 'get_property', arity: 2, exported: true,
      run: (rt, args) => result(rt, propertyTerm(rt, element(rt, rt.read(args, 0))
        [text(rt.read(args, 1))])),
    },
    {
      name: 'focus', arity: 1, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        if (typeof found.focus !== 'function') return result(rt, rt.atom('unsupported'));
        found.focus();
        return result(rt);
      },
    },
    {
      name: 'blur', arity: 1, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        if (typeof found.blur !== 'function') return result(rt, rt.atom('unsupported'));
        found.blur();
        return result(rt);
      },
    },
    {
      name: 'scroll_into_view', arity: 1, exported: true,
      run: (rt, args) => {
        const found = element(rt, rt.read(args, 0));
        if (typeof found.scrollIntoView !== 'function') return result(rt, rt.atom('unsupported'));
        found.scrollIntoView({behavior: 'smooth', block: 'center'});
        return result(rt);
      },
    },
    {
      name: 'listen', arity: 3, exported: true,
      run: (rt, args, state, budget, pid) => {
        let detach = () => {};
        try {
          const found = element(rt, rt.read(args, 0));
          const eventType = rt.read(args, 1);
          if (!rt.isType('is_atom', eventType)) rt.raiseError(rt.atom('badarg'));
          const type = Symbol.keyFor(eventType);
          if (!type) rt.raiseError(rt.atom('badarg'));
          if (typeof found.addEventListener !== 'function') {
            return result(rt, rt.tuple([rt.atom('error'), rt.atom('unsupported_target')]));
          }
          const options = list(rt, rt.read(args, 2));
          const flags = {capture: false, prevent_default: false, stop_propagation: false};
          for (const option of options) {
            if (!rt.isType('is_tuple', option) || rt.tupleSize(option) !== 2 ||
                !rt.isType('is_atom', rt.tupleElement(option, 1)) ||
                !rt.isType('is_boolean', rt.tupleElement(option, 2))) {
              rt.raiseError(rt.atom('badarg'));
            }
            const name = Symbol.keyFor(rt.tupleElement(option, 1));
            if (!Object.hasOwn(flags, name) || Object.hasOwn(flags, `${name}__set`)) {
              rt.raiseError(rt.atom('badarg'));
            }
            flags[name] = rt.tupleElement(option, 2) === rt.atom('true');
            flags[`${name}__set`] = true;
          }
          const ref = rt.makeRef();
          const callback = event => {
            if (!subscriptions.has(ref) || !runtime.isProcessAlive(pid)) return;
            if (flags.prevent_default) event.preventDefault?.();
            if (flags.stop_propagation) event.stopPropagation?.();
            const message = rt.tuple([
              rt.atom('dom_event'), ref, rt.atom(type), eventMap(rt, event),
            ]);
            runtime.sendMessage(runtime.processHandle(pid), message);
          };
          found.addEventListener(type, callback, {capture: flags.capture});
          subscriptions.set(ref, {pid, found, callback, capture: flags.capture, type});
          try {
            detach = runtime.onProcessExit(pid, () => {
              const record = subscriptions.get(ref);
              if (!record) return;
              subscriptions.delete(ref);
              record.found.removeEventListener(type, record.callback, {capture: record.capture});
            });
          } catch (error) {
            found.removeEventListener(type, callback, {capture: flags.capture});
            subscriptions.delete(ref);
            if (error?.reason === runtime.atom('badarg') || String(error).includes('badarg')) {
              return result(rt, rt.tuple([rt.atom('error'), rt.atom('scheduled_process_required')]));
            }
            throw error;
          }
          subscriptions.get(ref).detach = detach;
          return result(rt, rt.tuple([rt.atom('ok'), ref]));
        } catch (error) {
          if (error?.reason === rt.atom('badarg')) rt.raiseError(rt.atom('badarg'));
          throw error;
        }
      },
    },
    {
      name: 'unlisten', arity: 1, exported: true,
      run: (rt, args, state, budget, pid) => {
        const ref = rt.read(args, 0);
        const record = subscriptions.get(ref);
        if (!record || record.pid !== pid) rt.raiseError(rt.atom('badarg'));
        subscriptions.delete(ref);
        record.found.removeEventListener(record.type, record.callback, {capture: record.capture});
        record.detach();
        return result(rt);
      },
    },
  ];
}
