-module(gomoku).
-export([listen/0]).

-define(SIZE, 15).
-define(CELLS, 225).

listen() ->
    BoardEl = dom:element_by_id(<<"board">>),
    Status = dom:element_by_id(<<"game-status">>),
    Score = dom:element_by_id(<<"move-count">>),
    Reset = dom:element_by_id(<<"new-game">>),
    Difficulty = dom:element_by_id(<<"difficulty">>),
    Board = lists:duplicate(?CELLS, empty),
    case {dom:listen(BoardEl, click, []), dom:listen(Reset, click, [])} of
        {{ok, BoardRef}, {ok, ResetRef}} ->
            dom:set_text(Status, <<"Your turn - place a black stone">>),
            loop(Board, Status, Score, BoardRef, ResetRef, Difficulty, 0, playing, none);
        _ -> dom:set_text(Status, <<"Unable to start the game">>)
    end.

loop(Board, Status, Score, BoardRef, ResetRef, Difficulty, Moves, State, Last) ->
    receive
        {dom_event, ResetRef, click, _} ->
            Empty = lists:duplicate(?CELLS, empty),
            render(Empty, none),
            dom:set_text(Status, <<"Your turn - place a black stone">>),
            dom:set_text(Score, <<"0">>),
            loop(Empty, Status, Score, BoardRef, ResetRef, Difficulty, 0, playing, none);
        {dom_event, BoardRef, click, #{target_id := Id}} when State =:= playing ->
            case cell_index(Id) of
                {ok, Index} ->
                    case nth(Index, Board) of
                        empty -> play(Board, Index, Status, Score, BoardRef, ResetRef,
                                      Difficulty, Moves, Last);
                        _ -> loop(Board, Status, Score, BoardRef, ResetRef, Difficulty,
                                  Moves, State, Last)
                    end;
                error -> loop(Board, Status, Score, BoardRef, ResetRef, Difficulty,
                              Moves, State, Last)
            end;
        {dom_event, BoardRef, click, _} ->
            loop(Board, Status, Score, BoardRef, ResetRef, Difficulty, Moves, State, Last)
    end.

play(Board, Index, Status, Score, BoardRef, ResetRef, Difficulty, Moves, Last) ->
    PlayerBoard = put(Index, black, Board),
    update_stone(Last, Index, black),
    case wins(PlayerBoard, Index, black) of
        true ->
            dom:set_text(Status, <<"You win - beautifully played">>),
            dom:set_text(Score, integer_to_binary(Moves + 1)),
            loop(PlayerBoard, Status, Score, BoardRef, ResetRef, Difficulty,
                 Moves + 1, over, Index);
        false when Moves + 1 =:= ?CELLS ->
            dom:set_text(Status, <<"A draw - that was a close game">>),
            dom:set_text(Score, integer_to_binary(Moves + 1)),
            loop(PlayerBoard, Status, Score, BoardRef, ResetRef, Difficulty,
                 Moves + 1, over, Index);
        false ->
            Level = level(dom:read_value(Difficulty)),
            ComputerIndex = choose_move(PlayerBoard, Level),
            ComputerBoard = put(ComputerIndex, white, PlayerBoard),
            update_stone(Index, ComputerIndex, white),
            dom:set_text(Score, integer_to_binary(Moves + 2)),
            case wins(ComputerBoard, ComputerIndex, white) of
                true ->
                    dom:set_text(Status, <<"The computer wins - try another round">>),
                    loop(ComputerBoard, Status, Score, BoardRef, ResetRef, Difficulty,
                         Moves + 2, over, ComputerIndex);
                false ->
                    dom:set_text(Status, <<"Your turn - place a black stone">>),
                    loop(ComputerBoard, Status, Score, BoardRef, ResetRef, Difficulty,
                         Moves + 2, playing, ComputerIndex)
            end
    end.

cell_index(<<"cell-", Rest/binary>>) ->
    case binary:split(Rest, <<"-">>) of
        [RowBin, ColBin] ->
            try
                Row = binary_to_integer(RowBin), Col = binary_to_integer(ColBin),
                case Row >= 0 andalso Row < ?SIZE andalso Col >= 0 andalso Col < ?SIZE of
                    true -> {ok, Row * ?SIZE + Col + 1};
                    false -> error
                end
            catch _:_ -> error end;
        _ -> error
    end;
cell_index(_) -> error.

render(Board, Last) -> render(Board, 1, Last).
render([], _Index, _Last) -> ok;
render([Cell | Rest], Index, Last) ->
    Row = (Index - 1) div ?SIZE,
    Col = (Index - 1) rem ?SIZE,
    Id = <<"cell-", (integer_to_binary(Row))/binary, "-", (integer_to_binary(Col))/binary>>,
    El = dom:element_by_id(Id),
    case Cell of
        empty -> dom:set_text(El, <<>>), dom:remove_class(El, <<"stone-black">>), dom:remove_class(El, <<"stone-white">>);
        black -> dom:set_text(El, <<>>), dom:add_class(El, <<"stone-black">>), dom:remove_class(El, <<"stone-white">>);
        white -> dom:set_text(El, <<>>), dom:add_class(El, <<"stone-white">>), dom:remove_class(El, <<"stone-black">>)
    end,
    dom:remove_class(El, <<"last-move">>),
    case Index =:= Last of true -> dom:add_class(El, <<"last-move">>); false -> ok end,
    case Cell of
        empty -> dom:remove_attribute(El, <<"aria-label">>);
        _ -> dom:set_attribute(El, <<"aria-label">>, cell_label(Row, Col, Cell))
    end,
    render(Rest, Index + 1, Last).

update_stone(Previous, Index, Side) ->
    case Previous of
        none -> ok;
        _ -> dom:remove_class(cell_element(Previous), <<"last-move">>)
    end,
    El = cell_element(Index),
    dom:set_text(El, <<>>),
    case Side of
        black -> dom:add_class(El, <<"stone-black">>), dom:remove_class(El, <<"stone-white">>);
        white -> dom:add_class(El, <<"stone-white">>), dom:remove_class(El, <<"stone-black">>)
    end,
    dom:add_class(El, <<"last-move">>),
    Row = (Index - 1) div ?SIZE,
    Col = (Index - 1) rem ?SIZE,
    dom:set_attribute(El, <<"aria-label">>, cell_label(Row, Col, Side)).

cell_element(Index) ->
    Row = (Index - 1) div ?SIZE,
    Col = (Index - 1) rem ?SIZE,
    dom:element_by_id(<<"cell-", (integer_to_binary(Row))/binary, "-", (integer_to_binary(Col))/binary>>).

cell_label(Row, Col, black) -> <<"Black stone, row ", (integer_to_binary(Row + 1))/binary, ", column ", (integer_to_binary(Col + 1))/binary>>;
cell_label(Row, Col, white) -> <<"White stone, row ", (integer_to_binary(Row + 1))/binary, ", column ", (integer_to_binary(Col + 1))/binary>>.

level(<<"easy">>) -> easy;
level(<<"expert">>) -> expert;
level(_) -> club.

choose_move(Board, easy) ->
    case tactical_moves(Board, white) of
        [Index | _] -> Index;
        [] -> best_move(Board, white, 0)
    end;
choose_move(Board, club) ->
    case tactical_moves(Board, white) of
        [Index | _] -> Index;
        [] -> case tactical_moves(Board, black) of
            [Index | _] -> Index;
            [] -> best_move(Board, white, 1)
        end
    end;
choose_move(Board, expert) ->
    case tactical_moves(Board, white) of
        [Index | _] -> Index;
        [] -> case tactical_moves(Board, black) of
            [Index | _] -> Index;
            [] -> expert_move(Board)
        end
    end.

tactical_moves(Board, Side) ->
    [I || I <- candidate_moves(Board), nth(I, Board) =:= empty,
          wins(put(I, Side, Board), I, Side)].

best_move(Board, Side, DefenseWeight) ->
    case ranked_moves(Board, Side, DefenseWeight) of
        [{_Score, Index} | _] -> Index;
        [] -> 113
    end.

expert_move(Board) ->
    Top = take(5, ranked_moves(Board, white, 2)),
    case Top of
        [] -> 113;
        _ ->
            Evaluated = [{Score - best_reply_score(put(Index, white, Board), black) div 2,
                          Score, Index} || {Score, Index} <- Top],
            {_Value, _Base, Best} = hd(lists:sort(fun better_expert_move/2, Evaluated)),
            Best
    end.

better_expert_move({ValueA, BaseA, IndexA}, {ValueB, BaseB, IndexB}) ->
    ValueA > ValueB orelse
        (ValueA =:= ValueB andalso
         (BaseA > BaseB orelse (BaseA =:= BaseB andalso IndexA < IndexB))).

best_reply_score(Board, Side) ->
    scores(Board, Side, 0, 0).

scores(Board, Side, _Weight, Best) ->
    lists:max([Best | [attack_score(put(Index, Side, Board), Index, Side)
                       || Index <- candidate_moves(Board), nth(Index, Board) =:= empty]]).

ranked_moves(Board, Side, DefenseWeight) ->
    Scored = [{placement_score(Board, Index, Side, DefenseWeight), Index}
              || Index <- candidate_moves(Board), nth(Index, Board) =:= empty],
    lists:sort(fun better_move/2, Scored).

better_move({ScoreA, IndexA}, {ScoreB, IndexB}) ->
    ScoreA > ScoreB orelse (ScoreA =:= ScoreB andalso IndexA < IndexB).

placement_score(Board, Index, Side, DefenseWeight) ->
    SideBoard = put(Index, Side, Board),
    Opponent = other(Side),
    Attack = attack_score(SideBoard, Index, Side),
    Defense = attack_score(put(Index, Opponent, Board), Index, Opponent),
    Row = (Index - 1) div ?SIZE,
    Col = (Index - 1) rem ?SIZE,
    Center = max(0, 14 - abs(Row - 7) - abs(Col - 7)),
    Attack * 2 + Defense * DefenseWeight + Center.

other(black) -> white;
other(white) -> black.

attack_score(Board, Index, Side) ->
    Row = (Index - 1) div ?SIZE,
    Col = (Index - 1) rem ?SIZE,
    line_pattern(Board, Row, Col, 1, 0, Side) +
        line_pattern(Board, Row, Col, 0, 1, Side) +
        line_pattern(Board, Row, Col, 1, 1, Side) +
        line_pattern(Board, Row, Col, 1, -1, Side).

line_pattern(Board, Row, Col, DR, DC, Side) ->
    {Forward, OpenA} = run(Board, Row, Col, DR, DC, Side, 0),
    {Backward, OpenB} = run(Board, Row, Col, -DR, -DC, Side, 0),
    pattern_value(Forward + Backward + 1, OpenA + OpenB).

run(Board, Row, Col, DR, DC, Side, Count) ->
    R = Row + DR,
    C = Col + DC,
    case R >= 0 andalso R < ?SIZE andalso C >= 0 andalso C < ?SIZE of
        false -> {Count, 0};
        true -> case nth(R * ?SIZE + C + 1, Board) of
            Side -> run(Board, R, C, DR, DC, Side, Count + 1);
            empty -> {Count, 1};
            _ -> {Count, 0}
        end
    end.

pattern_value(Length, _Open) when Length >= 5 -> 1000000000;
pattern_value(4, 2) -> 10000000;
pattern_value(4, 1) -> 25000;
pattern_value(3, 2) -> 12000;
pattern_value(3, 1) -> 1800;
pattern_value(2, 2) -> 1000;
pattern_value(2, 1) -> 180;
pattern_value(1, 2) -> 60;
pattern_value(1, 1) -> 12;
pattern_value(_, _) -> 0.

take(Count, Values) -> take(Count, Values, []).
take(0, _Values, Acc) -> lists:reverse(Acc);
take(_Count, [], Acc) -> lists:reverse(Acc);
take(Count, [Value | Rest], Acc) -> take(Count - 1, Rest, [Value | Acc]).

candidate_moves(Board) ->
    Moves = candidates(Board, 1, []),
    case Moves of
        [] -> [113];
        _ -> Moves
    end.

candidates([], _Index, Acc) -> lists:usort(Acc);
candidates([empty | Rest], Index, Acc) -> candidates(Rest, Index + 1, Acc);
candidates([_Stone | Rest], Index, Acc) ->
    candidates(Rest, Index + 1, add_neighbors(Index, Acc)).

add_neighbors(Index, Acc) ->
    Row = (Index - 1) div ?SIZE,
    Col = (Index - 1) rem ?SIZE,
    add_neighbors(max(0, Row - 2), min(14, Row + 2),
                  max(0, Col - 2), min(14, Col + 2), Acc).

add_neighbors(R, MaxR, _MinC, _MaxC, Acc) when R > MaxR -> Acc;
add_neighbors(R, MaxR, MinC, MaxC, Acc) ->
    Acc1 = add_neighbor_cols(R, MinC, MaxC, Acc),
    add_neighbors(R + 1, MaxR, MinC, MaxC, Acc1).

add_neighbor_cols(R, C, MaxC, Acc) ->
    case C > MaxC of
        true -> Acc;
        false -> add_neighbor_cols(R, C + 1, MaxC, [R * ?SIZE + C + 1 | Acc])
    end.

wins(Board, Index, Side) ->
    Row = (Index - 1) div ?SIZE, Col = (Index - 1) rem ?SIZE,
    lists:any(fun({DR, DC}) ->
        1 + ray(Board, Row, Col, DR, DC, Side) + ray(Board, Row, Col, -DR, -DC, Side) >= 5
    end, [{1,0},{0,1},{1,1},{1,-1}]).

ray(Board, Row, Col, DR, DC, Side) ->
    R = Row + DR, C = Col + DC,
    case R >= 0 andalso R < ?SIZE andalso C >= 0 andalso C < ?SIZE of
        true -> case nth(R * ?SIZE + C + 1, Board) of Side -> 1 + ray(Board, R, C, DR, DC, Side); _ -> 0 end;
        false -> 0
    end.

nth(1, [Head | _]) -> Head;
nth(N, [_ | Tail]) -> nth(N - 1, Tail).
put(1, Value, [_ | Tail]) -> [Value | Tail];
put(N, Value, [Head | Tail]) -> [Head | put(N - 1, Value, Tail)].
