import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const tempDir = mkdtempSync(join(tmpdir(), 'beam2js-input-limits-'));
const oversizedFile = join(tempDir, 'oversized.beam');
const outputFile = join(tempDir, 'existing.mjs');
try {
  execFileSync('erlc', ['-o', tempDir, 'fixtures/slice_helper.erl'], {timeout: 30000});
  const fd = openSync(oversizedFile, 'w');
  try {
    ftruncateSync(fd, 32 * 1024 * 1024 + 1);
  } finally {
    closeSync(fd);
  }
  writeFileSync(outputFile, 'existing output');
  const invalid = spawnSync(join(process.cwd(), '_build/default/bin/beam2js'),
    [oversizedFile, outputFile], {encoding: 'utf8', timeout: 30000});
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /input exceeds 32 MiB/);
  assert.equal(readFileSync(outputFile, 'utf8'), 'existing output');

  const checks = `
    [BeamPath, OversizedPath] = init:get_plain_arguments(),
    {ok, Beam} = file:read_file(BeamPath),
    {ok, Beam} = beam2js_input:prepare(Beam),
    Fail = fun(Expected, Result) ->
        case Result of
            {error, Expected} -> ok;
            Other -> erlang:error({expected_error, Expected, Other})
        end
    end,
    Chunk = fun(Id, Payload) ->
        Size = byte_size(Payload),
        Padding = (4 - (Size rem 4)) rem 4,
        <<Id/binary, Size:32/unsigned-big, Payload/binary, 0:Padding/unit:8>>
    end,
    MakeBeam = fun(Chunks) ->
        Data = iolist_to_binary(Chunks),
        <<"FOR1", (byte_size(Data) + 4):32/unsigned-big, "BEAM", Data/binary>>
    end,
    Fail("input must be a BEAM container or gzip-wrapped BEAM",
         beam2js_input:prepare(<<"not a beam">>)),
    Fail("invalid gzip-wrapped BEAM input",
         beam2js_input:prepare(<<31, 139, 8>>)),
    Fail("invalid BEAM container size",
         beam2js_input:prepare(<<"FOR1", 0:32/unsigned-big, "BEAM">>)),
    Fail("invalid BEAM chunk size",
         beam2js_input:prepare(MakeBeam([<<"Abcd", 4:32/unsigned-big, 1>>]))),
    Fail("BEAM file exceeds 1024 chunks",
         beam2js_input:prepare(MakeBeam(lists:duplicate(1025, Chunk(<<"X001">>, <<>>))))),
    {error, input_too_large} = beam2js_input:read_file(OversizedPath),
    Plain = <<0:32/unsigned-big>>,
    Compressed = zlib:compress(Plain),
    {ok, _} = beam2js_input:prepare(
        MakeBeam([Chunk(<<"LitT">>, <<(byte_size(Plain)):32/unsigned-big, Compressed/binary>>)])),
    {ok, {_, Stripped}} = beam_lib:strip(Beam),
    {ok, _} = beam2js_input:prepare(Stripped),
    {ok, _} = beam2js:compile_binary(Stripped),
    Max = 32 * 1024 * 1024,
    TooLargeDeclared = MakeBeam([
        Chunk(<<"LitT">>, <<(Max + 1):32/unsigned-big, Compressed/binary>>)
    ]),
    Fail("BEAM literal chunk exceeds 32 MiB decompressed limit",
         beam2js_input:prepare(TooLargeDeclared)),
    Fail("BEAM literal chunk exceeds 32 MiB decompressed limit",
         beam2js:compile_binary(TooLargeDeclared)),
    Expansion = binary:copy(<<0>>, Max + 1),
    Bomb = zlib:compress(Expansion),
    BombBeam = MakeBeam([Chunk(<<"LitT">>, <<Max:32/unsigned-big, Bomb/binary>>)]),
    Fail("BEAM literal chunk exceeds 32 MiB decompressed limit",
         beam2js_input:prepare(BombBeam)),
    Fail("gzip-wrapped BEAM exceeds 32 MiB decompressed limit",
         beam2js_input:prepare(zlib:gzip(Expansion))),
    io:format("Bounded BEAM input and literal decompression checks passed~n"),
    halt()
  `;

  execFileSync('erl', [
    '-noshell',
    '-pa', '_build/default/lib/beam2js/ebin',
    '-eval', checks,
    '-extra', join(tempDir, 'slice_helper.beam'), oversizedFile,
  ], {encoding: 'utf8', timeout: 60000, stdio: 'inherit'});
} finally {
  rmSync(tempDir, {recursive: true, force: true});
}
