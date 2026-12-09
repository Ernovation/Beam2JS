-module(beam2js_etf).
-export([validate/2, term_depth/1]).

-spec term_depth(term()) -> non_neg_integer().
term_depth(Term) ->
    term_depth([{Term, 0}], 0).

validate(<<131, EncodedTerm/binary>>, MaxDepth)
        when is_integer(MaxDepth), MaxDepth >= 0 ->
    case scan_term(EncodedTerm, 0, MaxDepth) of
        {ok, <<>>} -> ok;
        _ -> error
    end;
validate(_, _) ->
    error.

term_depth([], MaxDepth) ->
    MaxDepth;
term_depth([{Term, Depth} | Rest], MaxDepth) ->
    NextMaxDepth = case is_function(Term) of
                       true -> max(MaxDepth, Depth + 1);
                       false -> max(MaxDepth, Depth)
                   end,
    term_depth(term_children(Term, Depth) ++ Rest, NextMaxDepth).

term_children(Term, Depth) when is_tuple(Term) ->
    [{Element, Depth + 1} || Element <- tuple_to_list(Term)];
term_children(Term, Depth) when is_map(Term) ->
    maps:fold(fun(Key, Value, Acc) ->
        [{Key, Depth + 1}, {Value, Depth + 1} | Acc]
    end, [], Term);
term_children([_ | _] = Term, Depth) ->
    {Elements, Tail} = list_parts(Term, []),
    case is_string_term(Elements, Tail) of
        true -> [];
        false ->
            NestedElements = [{Element, Depth + 1} || Element <- Elements],
            case Tail of
                [] -> NestedElements;
                _ -> [{Tail, Depth + 1} | NestedElements]
            end
    end;
term_children(Term, Depth) when is_function(Term) ->
    {env, Environment} = erlang:fun_info(Term, env),
    [{Value, Depth + 1} || Value <- Environment];
term_children(_Term, _Depth) ->
    [].

list_parts([], Acc) ->
    {lists:reverse(Acc), []};
list_parts([Head | Tail], Acc) ->
    list_parts(Tail, [Head | Acc]);
list_parts(Tail, Acc) ->
    {lists:reverse(Acc), Tail}.

is_string_term(Elements, []) when length(Elements) < 65536 ->
    lists:all(fun(Value) -> is_integer(Value) andalso Value >= 0 andalso Value < 256 end,
              Elements);
is_string_term(_Elements, _Tail) ->
    false.

scan_term(_Encoded, Depth, MaxDepth) when Depth > MaxDepth ->
    error;
scan_term(<<97, _Value:8, Rest/binary>>, _Depth, _MaxDepth) ->
    {ok, Rest};
scan_term(<<98, _Value:32, Rest/binary>>, _Depth, _MaxDepth) ->
    {ok, Rest};
scan_term(<<70, _Value:64, Rest/binary>>, _Depth, _MaxDepth) ->
    {ok, Rest};
scan_term(<<99, _Value:31/binary, Rest/binary>>, _Depth, _MaxDepth) ->
    {ok, Rest};
scan_term(<<Tag, Length:8, Rest/binary>>, _Depth, _MaxDepth)
        when Tag =:= 115; Tag =:= 119 ->
    skip_bytes(Length, Rest);
scan_term(<<Tag, Length:16/unsigned-big, Rest/binary>>, _Depth, _MaxDepth)
        when Tag =:= 100; Tag =:= 118 ->
    skip_bytes(Length, Rest);
scan_term(<<106, Rest/binary>>, _Depth, _MaxDepth) ->
    {ok, Rest};
scan_term(<<107, Length:16/unsigned-big, Rest/binary>>, _Depth, _MaxDepth) ->
    skip_bytes(Length, Rest);
scan_term(<<109, Length:32/unsigned-big, Rest/binary>>, _Depth, _MaxDepth) ->
    skip_bytes(Length, Rest);
scan_term(<<77, Length:32/unsigned-big, Bits:8, Rest/binary>>, _Depth, _MaxDepth)
        when Length > 0, Bits >= 1, Bits =< 8 ->
    skip_bytes(Length, Rest);
scan_term(<<110, Length:8, _Sign:8, Rest/binary>>, _Depth, _MaxDepth) ->
    skip_bytes(Length, Rest);
scan_term(<<111, Length:32/unsigned-big, _Sign:8, Rest/binary>>, _Depth, _MaxDepth) ->
    skip_bytes(Length, Rest);
scan_term(<<104, Arity:8, Rest/binary>>, Depth, MaxDepth) ->
    scan_terms(Arity, Rest, Depth + 1, MaxDepth);
scan_term(<<105, Arity:32/unsigned-big, Rest/binary>>, Depth, MaxDepth) ->
    scan_terms(Arity, Rest, Depth + 1, MaxDepth);
scan_term(<<108, Length:32/unsigned-big, Rest/binary>>, Depth, MaxDepth) ->
    scan_list(Length, Rest, Depth, MaxDepth);
scan_term(<<116, Count:32/unsigned-big, Rest/binary>>, Depth, MaxDepth) ->
    scan_terms(Count * 2, Rest, Depth + 1, MaxDepth);
scan_term(<<88, Rest/binary>>, Depth, MaxDepth) ->
    scan_pid_node(Rest, 12, Depth, MaxDepth);
scan_term(<<103, Rest/binary>>, Depth, MaxDepth) ->
    scan_pid_node(Rest, 9, Depth, MaxDepth);
scan_term(<<Tag, Count:16/unsigned-big, Rest/binary>>, Depth, MaxDepth)
        when Tag =:= 90; Tag =:= 114 ->
    CreationSize = case Tag of 90 -> 4; 114 -> 1 end,
    case scan_term(Rest, Depth + 1, MaxDepth) of
        {ok, Tail} -> skip_bytes(CreationSize + Count * 4, Tail);
        error -> error
    end;
scan_term(<<101, Rest/binary>>, Depth, MaxDepth) ->
    case scan_term(Rest, Depth + 1, MaxDepth) of
        {ok, Tail} -> skip_bytes(5, Tail);
        error -> error
    end;
scan_term(<<113, Rest/binary>>, Depth, MaxDepth) ->
    scan_terms(3, Rest, Depth + 1, MaxDepth);
scan_term(<<112, _Size:32, _Arity:8, _Uniq:16/binary,
            _Index:32, Free:32/unsigned-big, Rest/binary>>, Depth, MaxDepth) ->
    scan_terms(4 + Free, Rest, Depth + 1, MaxDepth);
scan_term(<<200, _NodeId:16/binary, _Serial:64, Rest/binary>>, _Depth, _MaxDepth) ->
    {ok, Rest};
scan_term(<<201, _NodeId:16/binary, _Serial:64, Rest/binary>>, _Depth, _MaxDepth) ->
    {ok, Rest};
scan_term(_Encoded, _Depth, _MaxDepth) ->
    error.

scan_pid_node(Encoded, FieldsSize, Depth, MaxDepth) ->
    case scan_term(Encoded, Depth + 1, MaxDepth) of
        {ok, Rest} -> skip_bytes(FieldsSize, Rest);
        error -> error
    end.

scan_list(Length, Encoded, Depth, MaxDepth) ->
    case scan_terms(Length, Encoded, Depth + 1, MaxDepth) of
        {ok, <<106, Rest/binary>>} ->
            {ok, Rest};
        {ok, <<108, TailLength:32/unsigned-big, Rest/binary>>} ->
            scan_list(TailLength, Rest, Depth, MaxDepth);
        {ok, <<107, TailLength:16/unsigned-big, Rest/binary>>} ->
            skip_bytes(TailLength, Rest);
        {ok, Tail} ->
            scan_term(Tail, Depth + 1, MaxDepth);
        error ->
            error
    end.

scan_terms(0, Encoded, _Depth, _MaxDepth) ->
    {ok, Encoded};
scan_terms(Count, Encoded, Depth, MaxDepth) ->
    case scan_term(Encoded, Depth, MaxDepth) of
        {ok, Rest} -> scan_terms(Count - 1, Rest, Depth, MaxDepth);
        error -> error
    end.

skip_bytes(Count, Encoded) when Count =< byte_size(Encoded) ->
    {ok, binary:part(Encoded, Count, byte_size(Encoded) - Count)};
skip_bytes(_Count, _Encoded) ->
    error.
