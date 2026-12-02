import {Runtime} from '../../runtime/beam2js.mjs';

const runtime = new Runtime({moduleBaseURL: new URL('../../_build/crypto/', import.meta.url)});
const result = await runtime.invokeAsync('crypto_demo', 'run', []);
const hex = value => Buffer.from(runtime.bitstringBytes(value)).toString('hex');
const fields = Array.from({length: runtime.tupleSize(result)}, (_, index) => runtime.tupleElement(result, index + 1));

console.log(`SHA-256:       ${hex(fields[0])}`);
console.log(`SHA-512:       ${hex(fields[1])}`);
console.log(`HMAC-SHA-256:  ${hex(fields[2])}`);
console.log(`AES-128-CBC:   decrypted to "${new TextDecoder().decode(runtime.bitstringBytes(fields[3]))}"`);
console.log(`Random bytes:  ${fields[4]} bytes`);
