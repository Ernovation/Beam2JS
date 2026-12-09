-module(beam2js_input).
-export([read_file/1, prepare/1]).

-define(MAX_INPUT_SIZE, 32 * 1024 * 1024).
-define(MAX_LITERAL_SIZE, 32 * 1024 * 1024).
-define(MAX_CHUNKS, 1024).
-define(READ_SIZE, 64 * 1024).

read_file(Path) ->
    case file:open(Path, [read, binary, raw]) of
        {ok, Io} ->
            try read_chunks(Io, 0, [])
            after
                file:close(Io)
            end;
        {error, _} = Error ->
            Error
    end.

read_chunks(Io, Size, Chunks) ->
    ReadSize = min(?READ_SIZE, ?MAX_INPUT_SIZE + 1 - Size),
    case file:read(Io, ReadSize) of
        {ok, Chunk} ->
            NewSize = Size + byte_size(Chunk),
            case NewSize =< ?MAX_INPUT_SIZE of
                true -> read_chunks(Io, NewSize, [Chunk | Chunks]);
                false -> {error, input_too_large}
            end;
        eof ->
            {ok, iolist_to_binary(lists:reverse(Chunks))};
        {error, _} = Error ->
            Error
    end.

prepare(Binary) when is_binary(Binary), byte_size(Binary) > ?MAX_INPUT_SIZE ->
    {error, "input exceeds 32 MiB"};
prepare(<<"FOR1", _/binary>> = Binary) ->
    prepare_raw(Binary);
prepare(<<31, 139, _/binary>> = Compressed) ->
    case inflate_gzip(Compressed) of
        {ok, Binary} -> prepare_raw(Binary);
        {error, _} = Error -> Error
    end;
prepare(Binary) when is_binary(Binary) ->
    {error, "input must be a BEAM container or gzip-wrapped BEAM"};
prepare(_) ->
    {error, "input must be a binary"}.

prepare_raw(<<"FOR1", ContainerSize:32/unsigned-big, "BEAM", Chunks/binary>> = Binary) ->
    case ContainerSize =:= byte_size(Binary) - 8 of
        true ->
            case validate_chunks(Chunks, 0, false) of
                ok -> {ok, Binary};
                {error, _} = Error -> Error
            end;
        false -> {error, "invalid BEAM container size"}
    end;
prepare_raw(_Binary) ->
    {error, "gzip input does not contain a raw FOR1 BEAM container"}.

validate_chunks(<<>>, _Count, _SawLiterals) ->
    ok;
validate_chunks(_Chunks, Count, _SawLiterals) when Count >= ?MAX_CHUNKS ->
    {error, "BEAM file exceeds 1024 chunks"};
validate_chunks(<<Id:4/binary, Size:32/unsigned-big, Rest/binary>>, Count, SawLiterals) ->
    PaddingSize = (4 - (Size rem 4)) rem 4,
    case Rest of
        <<Chunk:Size/binary, _Padding:PaddingSize/binary, Tail/binary>> ->
            case validate_chunk(Id, Chunk, SawLiterals) of
                {ok, NewSawLiterals} ->
                    validate_chunks(Tail, Count + 1, NewSawLiterals);
                {error, _} = Error ->
                    Error
            end;
        _ ->
            {error, "invalid BEAM chunk size"}
    end;
validate_chunks(_Chunks, _Count, _SawLiterals) ->
    {error, "truncated BEAM chunk header"}.

validate_chunk(<<"LitT">>, _Chunk, true) ->
    {error, "duplicate BEAM literal chunk"};
validate_chunk(<<"LitT">>, Chunk, false) ->
    case validate_literals(Chunk) of
        ok -> {ok, true};
        {error, _} = Error -> Error
    end;
validate_chunk(_Id, _Chunk, SawLiterals) ->
    {ok, SawLiterals}.

validate_literals(<<0:32/unsigned-big, _LiteralCount:32/unsigned-big, _/binary>>) ->
    ok;
validate_literals(<<0:32/unsigned-big, _/binary>>) ->
    {error, "invalid BEAM literal chunk"};
validate_literals(<<Size:32/unsigned-big, _/binary>>) when Size > ?MAX_LITERAL_SIZE ->
    {error, "BEAM literal chunk exceeds 32 MiB decompressed limit"};
validate_literals(<<Size:32/unsigned-big, Compressed/binary>>) when Size >= 4 ->
    case inflate_literals(Compressed, Size) of
        {ok, Size} -> ok;
        {ok, _OtherSize} -> {error, "BEAM literal chunk size mismatch"};
        {error, _} = Error -> Error
    end;
validate_literals(<<_Size:32/unsigned-big, _/binary>>) ->
    {error, "invalid BEAM literal chunk"};
validate_literals(_) ->
    {error, "invalid BEAM literal chunk"}.

inflate_literals(Compressed, MaxSize) ->
    Z = zlib:open(),
    try
        ok = zlib:inflateInit(Z),
        case inflate_chunks(Z, Compressed, MaxSize, 0) of
            {ok, Size} ->
                ok = zlib:inflateEnd(Z),
                {ok, Size};
            {error, _} = Error ->
                Error
        end
    catch
        error:badarg -> {error, "invalid compressed BEAM literal chunk"};
        error:data_error -> {error, "invalid compressed BEAM literal chunk"};
        error:einval -> {error, "invalid compressed BEAM literal chunk"}
    after
        zlib:close(Z)
    end.

inflate_gzip(Compressed) ->
    Z = zlib:open(),
    try
        ok = zlib:inflateInit(Z, 31),
        case inflate_gzip_chunks(Z, Compressed, ?MAX_INPUT_SIZE, 0, []) of
            {ok, Chunks} ->
                ok = zlib:inflateEnd(Z),
                {ok, iolist_to_binary(lists:reverse(Chunks))};
            {error, _} = Error ->
                Error
        end
    catch
        error:badarg -> {error, "invalid gzip-wrapped BEAM input"};
        error:data_error -> {error, "invalid gzip-wrapped BEAM input"};
        error:einval -> {error, "invalid gzip-wrapped BEAM input"}
    after
        zlib:close(Z)
    end.

inflate_gzip_chunks(Z, Input, MaxSize, Size, Chunks) ->
    case zlib:safeInflate(Z, Input) of
        {continue, Output} ->
            case add_gzip_output(Output, MaxSize, Size, Chunks) of
                {ok, NewSize, NewChunks} ->
                    inflate_gzip_chunks(Z, [], MaxSize, NewSize, NewChunks);
                {error, _} = Error -> Error
            end;
        {finished, Output} ->
            case add_gzip_output(Output, MaxSize, Size, Chunks) of
                {ok, _NewSize, NewChunks} -> {ok, NewChunks};
                {error, _} = Error -> Error
            end;
        {need_dictionary, _Adler, _Output} ->
            {error, "invalid gzip-wrapped BEAM input"}
    end.

add_gzip_output(Output, MaxSize, Size, Chunks) ->
    NewSize = Size + iolist_size(Output),
    case NewSize =< MaxSize of
        true -> {ok, NewSize, [Output | Chunks]};
        false -> {error, "gzip-wrapped BEAM exceeds 32 MiB decompressed limit"}
    end.

inflate_chunks(Z, Input, MaxSize, Size) ->
    case zlib:safeInflate(Z, Input) of
        {continue, Output} ->
            case add_output_size(Output, MaxSize, Size) of
                {ok, NewSize} -> inflate_chunks(Z, [], MaxSize, NewSize);
                {error, _} = Error -> Error
            end;
        {finished, Output} ->
            add_output_size(Output, MaxSize, Size);
        {need_dictionary, _Adler, _Output} ->
            {error, "invalid compressed BEAM literal chunk"}
    end.

add_output_size(Output, MaxSize, Size) ->
    NewSize = Size + iolist_size(Output),
    case NewSize =< MaxSize of
        true -> {ok, NewSize};
        false -> {error, "BEAM literal chunk exceeds 32 MiB decompressed limit"}
    end.
