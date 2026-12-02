-module(crypto_demo).
-export([run/0, listen/0, perform/4]).

listen() ->
    Run = dom:element_by_id(<<"run">>),
    Output = dom:element_by_id(<<"output">>),
    case dom:listen(Run, click, [{prevent_default, true}]) of
        {ok, Ref} ->
            dom:set_text(Output, <<"Ready. Choose an operation and run it.">>),
            event_loop(Ref, Output);
        _ -> dom:set_text(Output, <<"Unable to start the Erlang crypto workbench.">>)
    end.

event_loop(Ref, Output) ->
    receive
        {dom_event, Ref, click, _Event} ->
            run_from_page(Output),
            event_loop(Ref, Output)
    end.

run_from_page(Output) ->
    try
        Operation = dom:read_value(dom:element_by_id(<<"operation">>)),
        Message = dom:read_value(dom:element_by_id(<<"message">>)),
        KeyHex = dom:read_value(dom:element_by_id(<<"key">>)),
        IVHex = dom:read_value(dom:element_by_id(<<"iv">>)),
        dom:set_text(Output, evaluate(Operation, Message, KeyHex, IVHex))
    catch
        _:_ -> dom:set_text(Output,
            <<"Error: check that the key and IV are valid hex, and that the input matches the selected operation.">>)
    end.

evaluate(<<"sha256">>, Data, _KeyHex, _IVHex) ->
    <<"SHA-256 digest (hex)\n", (hex_encode(perform(sha256, Data, <<>>, <<>>)))/binary>>;
evaluate(<<"sha512">>, Data, _KeyHex, _IVHex) ->
    <<"SHA-512 digest (hex)\n", (hex_encode(perform(sha512, Data, <<>>, <<>>)))/binary>>;
evaluate(<<"hmac">>, Data, KeyHex, _IVHex) ->
    Key = hex_decode(KeyHex),
    <<"HMAC-SHA-256 (hex)\n", (hex_encode(perform(hmac_sha256, Data, Key, <<>>)))/binary>>;
evaluate(<<"aes-cbc-encrypt">>, Data, KeyHex, IVHex) ->
    Key = hex_decode(KeyHex), IV = hex_decode(IVHex),
    <<"Ciphertext (hex)\n", (hex_encode(perform(aes_cbc_encrypt, Data, Key, IV)))/binary>>;
evaluate(<<"aes-cbc-decrypt">>, DataHex, KeyHex, IVHex) ->
    Key = hex_decode(KeyHex), IV = hex_decode(IVHex),
    Plain = perform(aes_cbc_decrypt, hex_decode(DataHex), Key, IV),
    <<"Decrypted text\n", Plain/binary, "\n\nPlaintext (hex)\n", (hex_encode(Plain))/binary>>;
evaluate(<<"aes-ctr-encrypt">>, Data, KeyHex, IVHex) ->
    Key = hex_decode(KeyHex), IV = hex_decode(IVHex),
    <<"Ciphertext (hex)\n", (hex_encode(perform(aes_ctr_encrypt, Data, Key, IV)))/binary>>;
evaluate(<<"aes-ctr-decrypt">>, DataHex, KeyHex, IVHex) ->
    Key = hex_decode(KeyHex), IV = hex_decode(IVHex),
    Plain = perform(aes_ctr_decrypt, hex_decode(DataHex), Key, IV),
    <<"Decrypted text\n", Plain/binary, "\n\nPlaintext (hex)\n", (hex_encode(Plain))/binary>>;
evaluate(_, _, _, _) ->
    erlang:error(badarg).

run() ->
    Message = <<"Beam2JS crypto example">>,
    Key = <<0:128>>,
    IV = <<1:128>>,
    Ciphertext = perform(aes_cbc_encrypt, Message, Key, IV),
    Plaintext = perform(aes_cbc_decrypt, Ciphertext, Key, IV),
    {perform(sha256, Message, <<>>, <<>>),
     perform(sha512, Message, <<>>, <<>>),
     perform(hmac_sha256, Message, <<"demo secret">>, <<>>),
     Plaintext,
     byte_size(crypto:strong_rand_bytes(16))}.

perform(sha256, Data, _Key, _IV) ->
    crypto:hash(sha256, Data);
perform(sha512, Data, _Key, _IV) ->
    crypto:hash(sha512, Data);
perform(hmac_sha256, Data, Key, _IV) ->
    crypto:mac(hmac, sha256, Key, Data);
perform(aes_cbc_encrypt, Data, Key, IV) ->
    crypto:crypto_one_time(aes_cipher(Key, cbc), Key, IV, Data, true);
perform(aes_cbc_decrypt, Data, Key, IV) ->
    crypto:crypto_one_time(aes_cipher(Key, cbc), Key, IV, Data, false);
perform(aes_ctr_encrypt, Data, Key, IV) ->
    crypto:crypto_one_time(aes_cipher(Key, ctr), Key, IV, Data, true);
perform(aes_ctr_decrypt, Data, Key, IV) ->
    crypto:crypto_one_time(aes_cipher(Key, ctr), Key, IV, Data, false);
perform(_, _, _, _) ->
    erlang:error(badarg).

aes_cipher(Key, Mode) ->
    case byte_size(Key) of
        16 -> aes_cipher_id(128, Mode);
        24 -> aes_cipher_id(192, Mode);
        32 -> aes_cipher_id(256, Mode);
        _ -> erlang:error(badarg)
    end.

aes_cipher_id(128, cbc) -> aes_128_cbc;
aes_cipher_id(192, cbc) -> aes_192_cbc;
aes_cipher_id(256, cbc) -> aes_256_cbc;
aes_cipher_id(128, ctr) -> aes_128_ctr;
aes_cipher_id(192, ctr) -> aes_192_ctr;
aes_cipher_id(256, ctr) -> aes_256_ctr.

hex_decode(Binary) ->
    hex_decode(Binary, []).

hex_decode(<<>>, Acc) ->
    list_to_binary(lists:reverse(Acc));
hex_decode(<<C, Rest/binary>>, Acc) when C =:= 32; C =:= 9; C =:= 10; C =:= 13 ->
    hex_decode(Rest, Acc);
hex_decode(<<High, Low, Rest/binary>>, Acc) ->
    hex_decode(Rest, [(hex_nibble(High) bsl 4) bor hex_nibble(Low) | Acc]);
hex_decode(_, _) ->
    erlang:error(badarg).

hex_nibble(C) when C >= $0, C =< $9 -> C - $0;
hex_nibble(C) when C >= $a, C =< $f -> C - $a + 10;
hex_nibble(C) when C >= $A, C =< $F -> C - $A + 10;
hex_nibble(_) -> erlang:error(badarg).

hex_encode(Binary) ->
    list_to_binary(hex_encode(Binary, [])).

hex_encode(<<>>, Acc) ->
    lists:reverse(Acc);
hex_encode(<<Byte, Rest/binary>>, Acc) ->
    hex_encode(Rest, [hex_digit(Byte band 15), hex_digit(Byte bsr 4) | Acc]).

hex_digit(N) when N < 10 -> $0 + N;
hex_digit(N) -> $a + N - 10.
