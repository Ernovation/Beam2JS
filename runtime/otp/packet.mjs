import {BITSTRING, TUPLE, binary, charlist, is, listToArray} from './term.mjs';

const HEADER_FIELDS = [
  'Cache-Control', 'Connection', 'Date', 'Pragma', 'Transfer-Encoding', 'Upgrade', 'Via',
  'Accept', 'Accept-Charset', 'Accept-Encoding', 'Accept-Language', 'Authorization', 'From',
  'Host', 'If-Modified-Since', 'If-Match', 'If-None-Match', 'If-Range', 'If-Unmodified-Since',
  'Max-Forwards', 'Proxy-Authorization', 'Range', 'Referer', 'User-Agent', 'Age', 'Location',
  'Proxy-Authenticate', 'Public', 'Retry-After', 'Server', 'Vary', 'Warning', 'Www-Authenticate',
  'Allow', 'Content-Base', 'Content-Encoding', 'Content-Language', 'Content-Length',
  'Content-Location', 'Content-Md5', 'Content-Range', 'Content-Type', 'Etag', 'Expires',
  'Last-Modified', 'Accept-Ranges', 'Set-Cookie', 'Set-Cookie2', 'X-Forwarded-For', 'Cookie',
  'Keep-Alive', 'Proxy-Connection',
];
const HTTP_METHODS = new Set(['OPTIONS', 'GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'TRACE']);
const HTTP_SPECIAL = new Set(Array.from('()<>@,;:\\"/[]?={} \t', char => char.charCodeAt(0)));
const MAX_UINT = 0xffffffff;

const atomName = term => typeof term === 'symbol' ? Symbol.keyFor(term) : undefined;
const isSpace = byte => byte === 0x20 || byte === 0x09;
const isSpecial = byte => byte <= 32 || byte >= 128 || HTTP_SPECIAL.has(byte);
const toInteger = bytes => bytes.reduce((value, byte) => value * 256 + byte, 0);

function badarg(rt) {
  return rt.raiseError(rt.atom('badarg'));
}

function latin1(bytes) {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return text;
}

function toStringTerm(rt, bytes, binaryString) {
  return binaryString ? binary(rt, bytes) : charlist(rt, latin1(bytes));
}

function parseType(rt, type) {
  if (typeof type === 'bigint') {
    if (type === 0n) return 'raw';
    if (type === 1n || type === 2n || type === 4n) return String(type);
    return badarg(rt);
  }
  const name = atomName(type);
  if (['raw', 'asn1', 'cdr', 'sunrm', 'fcgi', 'tpkt', 'line',
    'http', 'httph', 'http_bin', 'httph_bin', 'ssl_tls'].includes(name)) return name;
  return badarg(rt);
}

function parseOptions(rt, term, type) {
  const options = listToArray(term);
  if (options === null) return badarg(rt);
  let packetSize = 0;
  let lineLength = 0;
  let delimiter = 10;
  for (const option of options) {
    if (!is(option, TUPLE) || option[1].length !== 2) return badarg(rt);
    const [key, value] = option[1];
    const name = atomName(key);
    if (typeof value !== 'bigint' || value < 0n || value > BigInt(MAX_UINT)) return badarg(rt);
    if (name === 'packet_size') packetSize = Number(value);
    else if (name === 'line_length') lineLength = Number(value);
    else if (name === 'line_delimiter' && type === 'line' && value <= 255n) delimiter = Number(value);
    else return badarg(rt);
  }
  return {packetSize, lineLength, delimiter};
}

function tooLarge(size, maximum) {
  return maximum !== 0 && size > maximum;
}

function framedLength(rt, type, bytes, packetSize) {
  const length = bytes.length;
  let headerSize;
  let payloadSize;
  switch (type) {
    case 'raw':
      return length === 0 ? 0 : length;
    case '1':
    case '2':
    case '4':
      headerSize = Number(type);
      if (length < headerSize) return 0;
      payloadSize = toInteger(bytes.subarray(0, headerSize));
      break;
    case 'sunrm':
      headerSize = 4;
      if (length < headerSize) return 0;
      payloadSize = toInteger(bytes.subarray(0, headerSize)) & 0x7fffffff;
      break;
    case 'asn1': {
      if (length < 2) return 0;
      let offset = 1;
      if ((bytes[0] & 0x1f) === 0x1f) {
        while (offset < length && (bytes[offset] & 0x80) !== 0) offset++;
        if (offset >= length) return 0;
        offset++;
      }
      if (offset >= length) return 0;
      const lengthByte = bytes[offset++];
      if ((lengthByte & 0x80) === 0) {
        payloadSize = lengthByte;
      } else {
        const octets = lengthByte & 0x7f;
        if (octets > 4) return -1;
        if (length - offset < octets) return 0;
        payloadSize = toInteger(bytes.subarray(offset, offset + octets));
        offset += octets;
      }
      headerSize = offset;
      break;
    }
    case 'cdr':
      headerSize = 12;
      if (length < headerSize) return 0;
      if (latin1(bytes.subarray(0, 4)) !== 'GIOP') return -1;
      payloadSize = (bytes[6] & 1) !== 0
        ? bytes[8] + bytes[9] * 0x100 + bytes[10] * 0x10000 + bytes[11] * 0x1000000
        : toInteger(bytes.subarray(8, 12));
      break;
    case 'fcgi':
      headerSize = 8;
      if (length < headerSize) return 0;
      if (bytes[0] !== 1) return -1;
      payloadSize = bytes[4] * 256 + bytes[5] + bytes[6];
      break;
    case 'tpkt': {
      headerSize = 4;
      if (length < headerSize) return 0;
      if (bytes[0] !== 3) return -1;
      const totalSize = bytes[2] * 256 + bytes[3];
      if (totalSize < headerSize) return -1;
      payloadSize = totalSize - headerSize;
      break;
    }
    case 'ssl_tls':
      headerSize = 5;
      if (length < headerSize) return 0;
      payloadSize = (bytes[0] & 0x80) !== 0 && bytes[2] === 1
        ? (bytes[0] & 0x7f) * 256 + bytes[1] - 3
        : bytes[3] * 256 + bytes[4];
      if (payloadSize < 0) return -1;
      break;
    default:
      return -1;
  }
  if (tooLarge(payloadSize, packetSize)) return -1;
  return headerSize + payloadSize;
}

function lineLength(bytes, packetSize, truncLength, delimiter) {
  const found = bytes.indexOf(delimiter);
  if (found >= 0) {
    const size = found + 1;
    if (tooLarge(size, packetSize)) return -1;
    return truncLength !== 0 && size > truncLength ? truncLength : size;
  }
  if (packetSize !== 0 && bytes.length > packetSize) return -1;
  if (truncLength !== 0 && bytes.length >= truncLength) return truncLength;
  return 0;
}

function httpLength(bytes, header, maximum) {
  const size = bytes.length;
  if (header && size >= 1 && bytes[0] === 10) return 1;
  if (header && size >= 2 && bytes[0] === 13 && bytes[1] === 10) return 2;
  let start = 0;
  while (true) {
    const end = bytes.indexOf(10, start);
    if (end < 0) return maximum !== 0 && size >= maximum ? -1 : 0;
    const packetSize = end + 1;
    if (!header) return tooLarge(packetSize, maximum) ? -1 : packetSize;
    if (packetSize < size && isSpace(bytes[packetSize]) && packetSize > 2) {
      start = packetSize;
      continue;
    }
    if (tooLarge(packetSize, maximum)) return -1;
    return packetSize === size ? 0 : packetSize;
  }
}

function packetLength(rt, type, bytes, packetSize, lineLengthOption) {
  if (type === 'line') return lineLength(bytes, packetSize, lineLengthOption, 10);
  if (type === 'http' || type === 'http_bin' || type === 'httph' || type === 'httph_bin') {
    const header = type === 'httph' || type === 'httph_bin';
    return httpLength(bytes, header, packetSize || lineLengthOption);
  }
  return framedLength(rt, type, bytes, packetSize);
}

function startsWithAscii(bytes, text) {
  if (bytes.length < text.length) return false;
  for (let i = 0; i < text.length; i++) {
    let byte = bytes[i];
    let expected = text.charCodeAt(i);
    if (byte >= 65 && byte <= 90) byte += 32;
    if (expected >= 65 && expected <= 90) expected += 32;
    if (byte !== expected) return false;
  }
  return true;
}

function titleCaseHeader(bytes) {
  const result = bytes.slice();
  let uppercase = true;
  for (let i = 0; i < result.length; i++) {
    const byte = result[i];
    if (byte === 45) {
      uppercase = true;
    } else if (uppercase) {
      if (byte >= 97 && byte <= 122) result[i] -= 32;
      uppercase = false;
    } else if (byte >= 65 && byte <= 90) {
      result[i] += 32;
    }
  }
  return result;
}

function tuple(rt, values) {
  return rt.tuple(values);
}

function httpError(rt, packet, binaryString) {
  return tuple(rt, [rt.atom('http_error'), toStringTerm(rt, packet, binaryString)]);
}

function parseHttpHeader(rt, packet, binaryString) {
  if (packet.length === 0) return rt.atom('http_eoh');
  let nameEnd = 0;
  while (nameEnd < packet.length && !isSpecial(packet[nameEnd])) nameEnd++;
  if (packet[nameEnd] !== 58) return httpError(rt, packet, binaryString);
  const nameBytes = packet.subarray(0, nameEnd);
  const unmodified = toStringTerm(rt, nameBytes, binaryString);
  let knownIndex = HEADER_FIELDS.findIndex(name => startsWithAscii(nameBytes, name));
  if (knownIndex >= 0 && nameBytes.length !== HEADER_FIELDS[knownIndex].length) knownIndex = -1;
  const name = knownIndex >= 0
    ? rt.atom(HEADER_FIELDS[knownIndex])
    : toStringTerm(rt, nameBytes.length > 50 ? nameBytes : titleCaseHeader(nameBytes), binaryString);
  let valueStart = nameEnd + 1;
  while (valueStart < packet.length && isSpace(packet[valueStart])) valueStart++;
  const value = toStringTerm(rt, packet.subarray(valueStart), binaryString);
  return tuple(rt, [rt.atom('http_header'), BigInt(knownIndex + 1), name, unmodified, value]);
}

function parseUri(rt, bytes, binaryString) {
  const text = latin1(bytes);
  const string = part => toStringTerm(rt, part, binaryString);
  if (text === '*') return rt.atom('*');
  if (text.length <= 1 || text.startsWith('/')) return tuple(rt, [rt.atom('abs_path'), string(bytes)]);
  const scheme = startsWithAscii(bytes, 'http://') ? 'http' :
    startsWithAscii(bytes, 'https://') ? 'https' : undefined;
  if (scheme !== undefined) {
    const prefix = scheme === 'http' ? 7 : 8;
    const rest = bytes.subarray(prefix);
    const slash = rest.indexOf(47);
    let authority = slash < 0 ? rest : rest.subarray(0, slash);
    const path = slash < 0 ? Uint8Array.of(47) : rest.subarray(slash);
    let host = authority;
    let port = 0;
    const colon = authority.indexOf(58);
    if (authority[0] === 91) {
      const close = authority.indexOf(93);
      if (close >= 0) {
        host = authority.subarray(0, close + 1);
        if (authority[close + 1] === 58) {
          const suffix = latin1(authority.subarray(close + 2));
          if (/^\d+$/.test(suffix)) port = Number(suffix);
        }
      }
    } else if (colon >= 0) {
      host = authority.subarray(0, colon);
      const suffix = latin1(authority.subarray(colon + 1));
      if (/^\d+$/.test(suffix)) port = Number(suffix);
    }
    return tuple(rt, [rt.atom('absoluteURI'), rt.atom(scheme), string(host),
      port === 0 ? rt.atom('undefined') : BigInt(port), string(path)]);
  }
  const colon = bytes.indexOf(58);
  if (colon >= 0) {
    return tuple(rt, [rt.atom('scheme'), string(bytes.subarray(0, colon)), string(bytes.subarray(colon + 1))]);
  }
  return string(bytes);
}

function readDigits(bytes, offset) {
  let value = 0;
  const start = offset;
  while (offset < bytes.length && bytes[offset] >= 48 && bytes[offset] <= 57) {
    value = value * 10 + bytes[offset++] - 48;
  }
  return {value, offset, found: offset > start};
}

function parseHttp(rt, packet, binaryString, header) {
  let end = packet.length;
  if (end >= 2 && packet[end - 2] === 13) end -= 2;
  else if (end >= 1 && packet[end - 1] === 10) end--;
  const line = packet.subarray(0, end);
  if (header) return parseHttpHeader(rt, line, binaryString);
  if (line.length >= 5 && latin1(line.subarray(0, 5)) === 'HTTP/') {
    let offset = 5;
    const major = readDigits(line, offset);
    if (!major.found || line[major.offset] !== 46) return httpError(rt, packet, binaryString);
    const minor = readDigits(line, major.offset + 1);
    if (!minor.found || minor.offset >= line.length || !isSpace(line[minor.offset])) {
      return httpError(rt, packet, binaryString);
    }
    offset = minor.offset;
    while (offset < line.length && isSpace(line[offset])) offset++;
    const status = readDigits(line, offset);
    offset = status.offset;
    const phraseStart = offset;
    while (offset < line.length && isSpace(line[offset])) offset++;
    if (offset === phraseStart && offset < line.length) return httpError(rt, packet, binaryString);
    return tuple(rt, [rt.atom('http_response'),
      tuple(rt, [BigInt(major.value), BigInt(minor.value)]), BigInt(status.value),
      toStringTerm(rt, line.subarray(offset), binaryString)]);
  }

  let offset = 0;
  while (offset < line.length && !isSpecial(line[offset])) offset++;
  if (offset === 0 || offset >= line.length || !isSpace(line[offset])) return httpError(rt, packet, binaryString);
  const methodBytes = line.subarray(0, offset);
  const methodText = latin1(methodBytes);
  const method = HTTP_METHODS.has(methodText) ? rt.atom(methodText) : toStringTerm(rt, methodBytes, binaryString);
  while (offset < line.length && isSpace(line[offset])) offset++;
  const uriStart = offset;
  while (offset < line.length && !isSpace(line[offset])) offset++;
  if (offset === uriStart) return httpError(rt, packet, binaryString);
  const uri = parseUri(rt, line.subarray(uriStart, offset), binaryString);
  while (offset < line.length && isSpace(line[offset])) offset++;
  if (offset === line.length) {
    return tuple(rt, [rt.atom('http_request'), method, uri, tuple(rt, [0n, 9n])]);
  }
  if (line.length - offset < 8 || latin1(line.subarray(offset, offset + 5)) !== 'HTTP/') {
    return httpError(rt, packet, binaryString);
  }
  const major = readDigits(line, offset + 5);
  if (!major.found || line[major.offset] !== 46) return httpError(rt, packet, binaryString);
  const minor = readDigits(line, major.offset + 1);
  if (!minor.found) return httpError(rt, packet, binaryString);
  return tuple(rt, [rt.atom('http_request'), method, uri,
    tuple(rt, [BigInt(major.value), BigInt(minor.value)])]);
}

function parseOptionsPacket(rt, type, bytes, packetLength) {
  const packet = bytes.subarray(0, packetLength);
  const rest = binary(rt, bytes.subarray(packetLength));
  if (type === 'http' || type === 'http_bin' || type === 'httph' || type === 'httph_bin') {
    const isBinaryString = type === 'http_bin' || type === 'httph_bin';
    const header = type === 'httph' || type === 'httph_bin';
    return tuple(rt, [rt.atom('ok'), parseHttp(rt, packet, isBinaryString, header), rest]);
  }
  if (type === 'ssl_tls') {
    if ((packet[0] & 0x80) !== 0 && packet[2] === 1) {
      const length = packet.length - 3;
      const normalized = Uint8Array.of(1, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
        ...packet.subarray(3));
      return tuple(rt, [rt.atom('ok'), tuple(rt, [rt.atom('ssl_tls'), rt.nil(), 22n,
        tuple(rt, [BigInt(packet[3]), BigInt(packet[4])]), binary(rt, normalized)]), rest]);
    }
    return tuple(rt, [rt.atom('ok'), tuple(rt, [rt.atom('ssl_tls'), rt.nil(), BigInt(packet[0]),
      tuple(rt, [BigInt(packet[1]), BigInt(packet[2])]), binary(rt, packet.subarray(5))]), rest]);
  }
  let body = packet;
  if (type === '1' || type === '2' || type === '4') body = packet.subarray(Number(type));
  else if (type === 'fcgi') body = packet.subarray(0, packet.length - packet[6]);
  return tuple(rt, [rt.atom('ok'), binary(rt, body), rest]);
}

export function decodePacket(rt, typeTerm, input, optionTerm) {
  const type = parseType(rt, typeTerm);
  if (!is(input, BITSTRING) || input[1][1] % 8 !== 0) return badarg(rt);
  const bytes = input[1][0].subarray(0, input[1][1] / 8);
  const options = parseOptions(rt, optionTerm, type);
  const {packetSize, lineLength: truncLength, delimiter} = options;
  const length = type === 'line'
    ? lineLength(bytes, packetSize, truncLength, delimiter)
    : packetLength(rt, type, bytes, packetSize, truncLength);
  if (length < 0) return tuple(rt, [rt.atom('error'), rt.atom('invalid')]);
  if (length === 0 || length > bytes.length) {
    return tuple(rt, [rt.atom('more'), length === 0 ? rt.atom('undefined') : BigInt(length)]);
  }
  return parseOptionsPacket(rt, type, bytes, length);
}
