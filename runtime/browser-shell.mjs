import {Runtime} from './beam2js.mjs';
import {terminalWidth} from './otp/src/prim_tty.nif.mjs';

const ANSI_COLORS = ['#000000', '#cd3131', '#0dbc79', '#e5e510',
  '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5'];
const ANSI_BRIGHT_COLORS = ['#666666', '#f14c4c', '#23d18b', '#f5f543',
  '#3b8eea', '#d670d6', '#29b8db', '#e5e5e5'];

function ansi256(code) {
  if (code < 16) return (code < 8 ? ANSI_COLORS : ANSI_BRIGHT_COLORS)[code % 8];
  if (code < 232) {
    const value = code - 16;
    const red = Math.floor(value / 36), green = Math.floor(value / 6) % 6, blue = value % 6;
    const channel = value => value ? 55 + value * 40 : 0;
    return `rgb(${channel(red)},${channel(green)},${channel(blue)})`;
  }
  const value = 8 + (code - 232) * 10;
  return `rgb(${value},${value},${value})`;
}

// A small VT-style text terminal. OTP's edlin handles editing and history;
// this adapter renders the resulting cursor, erase and SGR sequences.
export class BrowserTerminal {
  #element;
  #output;
  #input;
  #cursor;
  #listeners = new Set();
  #closeListeners = new Set();
  #resizeListeners = new Set();
  #resizeObserver;
  #lines = [[]];
  #styles = [[]];
  #row = 0;
  #column = 0;
  #pending = '';
  #style = {
    foreground: null, background: null, bold: false, dim: false, italic: false,
    underline: false, inverse: false, strike: false,
  };
  #controller = new AbortController();

  constructor(element, {label = 'Erlang shell'} = {}) {
    if (!(element instanceof HTMLElement)) throw new TypeError('terminal requires an HTML element');
    this.#element = element;
    this.#output = document.createElement('pre');
    this.#output.setAttribute('aria-label', `${label} output`);
    this.#output.style.cssText = 'margin:0;white-space:pre;min-height:100%;font:inherit;';
    this.#cursor = document.createElement('span');
    this.#cursor.setAttribute('aria-hidden', 'true');
    this.#cursor.dataset.beam2jsCursor = '';
    this.#cursor.style.cssText = 'display:inline-block;width:1ch;height:1em;margin-right:-1ch;vertical-align:-0.15em;background:currentColor;opacity:0.65;pointer-events:none;';
    this.#input = document.createElement('textarea');
    this.#input.setAttribute('aria-label', `${label} input`);
    this.#input.setAttribute('autocapitalize', 'off');
    this.#input.autocomplete = 'off';
    this.#input.spellcheck = false;
    this.#input.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;bottom:0;left:0;padding:0;border:0;';
    element.style.position ||= 'relative';
    element.append(this.#output, this.#input);
    this.#render();
    this.#resizeObserver = new ResizeObserver(() => {
      for (const callback of this.#resizeListeners) callback();
    });
    this.#resizeObserver.observe(element);
    const options = {signal: this.#controller.signal};
    element.addEventListener('click', () => this.#input.focus({preventScroll: true}), options);
    this.#input.addEventListener('keydown', event => {
      const modifier = event.ctrlKey || event.metaKey;
      // Let the browser perform clipboard paste into the hidden input. Its
      // input event below forwards the pasted text to the shell.
      if (modifier && !event.altKey && event.key.toLowerCase() === 'v') return;
      // Ctrl+C remains the shell interrupt when there is no selection. When
      // text is selected, leave the event to the browser's native copy action.
      if (modifier && !event.altKey && event.key.toLowerCase() === 'c' &&
          !getSelection()?.isCollapsed) return;
      const keys = {Enter: '\r', Backspace: '\x7f', Delete: '\x1b[3~', Tab: '\t', Escape: '\x1b',
        ArrowLeft: '\x1b[D', ArrowRight: '\x1b[C', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B',
        Home: '\x1b[H', End: '\x1b[F'};
      let data = keys[event.key];
      if (event.ctrlKey && !event.metaKey && !event.altKey && /^[a-z]$/i.test(event.key)) {
        data = String.fromCharCode(event.key.toUpperCase().charCodeAt(0) - 64);
      }
      if (data !== undefined) {
        event.preventDefault();
        this.send(data);
      }
    }, options);
    this.#input.addEventListener('input', event => {
      if (event.isComposing) return;
      if (this.#input.value) this.send(this.#input.value.replace(/\r?\n/g, '\r'));
      this.#input.value = '';
    }, options);
  }
  onData(callback) { this.#listeners.add(callback); return () => this.#listeners.delete(callback); }
  onClose(callback) { this.#closeListeners.add(callback); return () => this.#closeListeners.delete(callback); }
  onResize(callback) { this.#resizeListeners.add(callback); return () => this.#resizeListeners.delete(callback); }
  send(text) { for (const callback of this.#listeners) callback(text); }
  focus() { this.#input.focus({preventScroll: true}); }
  size() {
    const style = getComputedStyle(this.#element), font = Number.parseFloat(style.fontSize) || 16;
    return {columns: Math.max(20, Math.floor(this.#element.clientWidth / (font * 0.6))),
      rows: Math.max(5, Math.floor(this.#element.clientHeight / (Number.parseFloat(style.lineHeight) || font * 1.2)))};
  }
  write(text) {
    text = this.#pending + text;
    this.#pending = '';
    for (let i = 0; i < text.length;) {
      if (text[i] === '\x1b') {
        const remaining = text.slice(i);
        const sequence = /^\x1b\[([?;\d]*)([ -/]*[@-~])/.exec(remaining);
        if (!sequence) {
          if (remaining === '\x1b' || /^\x1b\[[?;\d]*$/.test(remaining)) this.#pending = remaining;
          else if (text[i + 1] === ']') {
            const end = /\x07|\x1b\\/.exec(text.slice(i + 2));
            if (!end) { this.#pending = remaining; break; }
            i += 2 + end.index + end[0].length; continue;
          }
          if (this.#pending) break;
          i += 2; continue;
        }
        this.#control(sequence[2], sequence[1]);
        i += sequence[0].length;
        continue;
      }
      const point = text.codePointAt(i), char = String.fromCodePoint(point);
      i += char.length;
      if (char === '\r') this.#column = 0;
      else if (char === '\n') { this.#row++; this.#column = 0; }
      else if (char === '\b') this.#column = Math.max(0, this.#column - 1);
      else if (char === '\t') this.#column += 8 - this.#column % 8;
      else if (point >= 32 && point !== 127) {
        const width = terminalWidth(point);
        if (width === 0) {
          let previous = this.#column - 1;
          while (previous > 0 && this.#line()[previous] === '') previous--;
          if (previous >= 0) this.#line()[previous] = (this.#line()[previous] ?? '') + char;
        } else {
          if (this.#column + width > this.size().columns) { this.#row++; this.#column = 0; }
          const style = this.#styleCss();
          this.#line()[this.#column] = char;
          this.#lineStyles()[this.#column++] = style;
          if (width === 2) {
            this.#line()[this.#column] = '';
            this.#lineStyles()[this.#column++] = style;
          }
        }
      }
      this.#line();
    }
    if (this.#lines.length > 10000) {
      const trim = this.#lines.length - 10000;
      this.#lines.splice(0, trim);
      this.#styles.splice(0, trim);
      this.#row = Math.max(0, this.#row - trim);
    }
    this.#render();
    this.#element.scrollTop = this.#element.scrollHeight;
  }
  #render() {
    const line = this.#line();
    let column = this.#column;
    let offset = Math.max(0, column - line.length);
    if (line[column] === '') { column--; offset = 1; }
    this.#cursor.style.transform = `translateX(${offset}ch)`;
    this.#output.replaceChildren();
    for (let row = 0; row < this.#row; row++) {
      this.#appendCells(this.#lines[row], this.#styles[row]);
      this.#output.append('\n');
    }
    this.#appendCells(line, this.#lineStyles(), 0, column);
    this.#output.append(this.#cursor);
    this.#appendCells(line, this.#lineStyles(), column);
    for (let row = this.#row + 1; row < this.#lines.length; row++) {
      this.#output.append('\n');
      this.#appendCells(this.#lines[row], this.#styles[row]);
    }
  }
  #appendCells(cells, styles, start = 0, end = cells.length) {
    let style = null;
    let text = '';
    const flush = () => {
      if (!text) return;
      if (style) {
        const span = document.createElement('span');
        span.style.cssText = style;
        span.textContent = text;
        this.#output.append(span);
      } else {
        this.#output.append(text);
      }
      text = '';
    };
    for (let index = start; index < Math.min(end, cells.length); index++) {
      const nextStyle = styles[index] ?? '';
      if (nextStyle !== style) {
        flush();
        style = nextStyle;
      }
      text += cells[index] ?? ' ';
    }
    flush();
  }
  #line() {
    while (this.#lines.length <= this.#row) this.#lines.push([]);
    return this.#lines[this.#row];
  }
  #lineStyles() {
    while (this.#styles.length <= this.#row) this.#styles.push([]);
    return this.#styles[this.#row];
  }
  #control(command, parameters) {
    const [a = 0, b = 0] = parameters.replace('?', '').split(';').map(Number), n = a || 1;
    if (command === 'm') this.#sgr(parameters);
    else if (command === 'A') this.#row = Math.max(0, this.#row - n);
    else if (command === 'B') this.#row += n;
    else if (command === 'C') this.#column += n;
    else if (command === 'D') this.#column = Math.max(0, this.#column - n);
    else if (command === 'G') this.#column = n - 1;
    else if (command === 'H' || command === 'f') { this.#row = n - 1; this.#column = (b || 1) - 1; }
    else if (command === 'K') {
      const line = this.#line(), styles = this.#lineStyles();
      if (a === 2) { line.length = 0; styles.length = 0; }
      else if (a === 1) { line.fill(' ', 0, this.#column + 1); styles.fill('', 0, this.#column + 1); }
      else { line.length = this.#column; styles.length = this.#column; }
    } else if (command === 'J') {
      if (a === 2) { this.#lines = [[]]; this.#styles = [[]]; this.#row = 0; this.#column = 0; }
      else {
        this.#lines.length = this.#row + 1;
        this.#styles.length = this.#row + 1;
        this.#line().length = this.#column;
        this.#lineStyles().length = this.#column;
      }
    }
  }
  #sgr(parameters) {
    const values = parameters === '' ? [0] : parameters.split(';').map(value => value === '' ? 0 : Number(value));
    for (let index = 0; index < values.length; index++) {
      const value = values[index];
      if (value === 0) this.#style = {
        foreground: null, background: null, bold: false, dim: false, italic: false,
        underline: false, inverse: false, strike: false,
      };
      else if (value === 1) this.#style.bold = true;
      else if (value === 2) this.#style.dim = true;
      else if (value === 3) this.#style.italic = true;
      else if (value === 4) this.#style.underline = true;
      else if (value === 7) this.#style.inverse = true;
      else if (value === 9) this.#style.strike = true;
      else if (value === 22) { this.#style.bold = false; this.#style.dim = false; }
      else if (value === 23) this.#style.italic = false;
      else if (value === 24) this.#style.underline = false;
      else if (value === 27) this.#style.inverse = false;
      else if (value === 29) this.#style.strike = false;
      else if (value === 39) this.#style.foreground = null;
      else if (value === 49) this.#style.background = null;
      else if (value >= 30 && value <= 37) this.#style.foreground = ANSI_COLORS[value - 30];
      else if (value >= 40 && value <= 47) this.#style.background = ANSI_COLORS[value - 40];
      else if (value >= 90 && value <= 97) this.#style.foreground = ANSI_BRIGHT_COLORS[value - 90];
      else if (value >= 100 && value <= 107) this.#style.background = ANSI_BRIGHT_COLORS[value - 100];
      else if (value === 38 || value === 48) {
        const isBackground = value === 48;
        const mode = values[++index];
        let color;
        if (mode === 5 && Number.isInteger(values[index + 1])) {
          color = ansi256(Math.max(0, Math.min(255, values[++index])));
        } else if (mode === 2 && values.length > index + 3 &&
                   values.slice(index + 1, index + 4).every(Number.isInteger)) {
          const [red, green, blue] = values.slice(index + 1, index + 4)
            .map(channel => Math.max(0, Math.min(255, channel)));
          color = `rgb(${red},${green},${blue})`;
          index += 3;
        }
        if (color) this.#style[isBackground ? 'background' : 'foreground'] = color;
      }
    }
  }
  #styleCss() {
    let {foreground, background} = this.#style;
    if (this.#style.inverse) [foreground, background] = [background, foreground];
    const rules = [];
    if (foreground) rules.push(`color:${foreground}`);
    if (background) rules.push(`background-color:${background}`);
    if (this.#style.bold) rules.push('font-weight:700');
    if (this.#style.dim) rules.push('opacity:0.65');
    if (this.#style.italic) rules.push('font-style:italic');
    if (this.#style.underline) rules.push('text-decoration:underline');
    if (this.#style.strike) rules.push('text-decoration:line-through');
    return rules.join(';');
  }
  dispose() {
    for (const callback of this.#closeListeners) callback();
    this.#controller.abort();
    this.#resizeObserver.disconnect();
    this.#listeners.clear(); this.#closeListeners.clear();
    this.#resizeListeners.clear();
    this.#cursor.remove();
    this.#input.remove();
  }
}

async function startBrowserSession(element, options, module, label) {
  const terminal = new BrowserTerminal(element, {label});
  let runtime, stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    terminal.dispose();
    if (!runtime) return;
    const processes = await runtime.invokeAsync('erlang', 'processes', []);
    for (let list = processes; list !== runtime.nil(); list = runtime.listTail(list)) {
      const pid = runtime.listHead(list);
      if (runtime.isProcessAlive(pid)) runtime.terminateProcess(pid, runtime.atom('kill'));
    }
  };
  try {
    runtime = new Runtime({...options, terminal, stdout: text => terminal.write(text)});
    const driver = await runtime.invokeAsync(module, 'start', []);
    if (!runtime.isType('is_pid', driver)) throw new Error('OTP user_drv failed to start');
    terminal.focus();
    return {runtime, terminal, stop};
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function startBrowserShell(element, options = {}) {
  return startBrowserSession(element, options, 'beam2js_shell', 'Erlang shell');
}

export async function startBrowserIEx(element, options = {}) {
  return startBrowserSession(element, options, 'beam2js_iex', 'IEx shell');
}
