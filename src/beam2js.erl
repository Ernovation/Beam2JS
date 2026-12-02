-module(beam2js).
-export([main/1, compile_file/2, compile_binary/1]).

-define(MAX_INPUT_SIZE, 32 * 1024 * 1024).

main(["serve" | Args]) ->
    beam2js_server:main(Args);
main([Input, Output]) ->
    case compile_file(Input, Output) of
        ok -> ok;
        {error, Reason} ->
            io:format(standard_error, "beam2js: ~ts: ~ts~n", [Input, Reason]),
            erlang:halt(1)
    end;
main(_) ->
    io:format(standard_error, "usage: beam2js INPUT.beam OUTPUT.mjs~n"
                              "       beam2js serve [OPTIONS]~n", []),
    erlang:halt(2).

compile_file(Input, Output) ->
    case file:read_file_info(Input) of
        {ok, Info} when element(2, Info) =< ?MAX_INPUT_SIZE ->
            case file:read_file(Input) of
                {ok, Binary} ->
                    case compile_binary(Binary) of
                        {ok, Source} -> write_output(Output, Source);
                        Error -> Error
                    end;
                {error, Reason} -> error_message("cannot read input: ~ts", [file:format_error(Reason)])
            end;
        {ok, _} -> {error, "input exceeds 32 MiB"};
        {error, Reason} -> error_message("cannot stat input: ~ts", [file:format_error(Reason)])
    end.

compile_binary(Binary) when is_binary(Binary), byte_size(Binary) =< ?MAX_INPUT_SIZE ->
    case erlang:system_info(otp_release) of
        "29" ->
            try beam_disasm:file(Binary) of
                {beam_file, Module, Exports, Attributes, CompileInfo, Functions} ->
                    Info = #{attributes => raw_chunk(Binary, "Attr", Attributes),
                             compile => raw_chunk(Binary, "CInf", CompileInfo),
                             md5 => module_md5(Binary)},
                    try generate(Module, Exports, Functions, module_atoms(Binary), Info) of
                        Source -> {ok, iolist_to_binary(Source)}
                    catch
                        throw:{unsupported, Detail} -> {error, lists:flatten(Detail)};
                        Class:Reason:Stack ->
                            error_message("internal compiler error (~p): ~tP at ~tP",
                                          [Class, Reason, 20, hd(Stack ++ [none]), 10])
                    end;
                Other -> error_message("cannot disassemble BEAM: ~tp", [Other])
            catch
                Class:Reason -> error_message("cannot disassemble BEAM (~p): ~tp", [Class, Reason])
            end;
        Release -> error_message("unsupported host OTP release ~s (requires OTP 29)", [Release])
    end;
compile_binary(Binary) when is_binary(Binary) ->
    {error, "input exceeds 32 MiB"}.

write_output(Output, Source) ->
    Temp = Output ++ "." ++ integer_to_list(erlang:unique_integer([positive, monotonic])) ++ ".tmp",
    case file:open(Temp, [write, binary, exclusive]) of
        {ok, File} ->
            Result = case file:write(File, Source) of
                ok -> file:close(File);
                {error, _} = WriteError ->
                    _ = file:close(File),
                    WriteError
            end,
            case Result of
                ok ->
                    case file:rename(Temp, Output) of
                        ok -> ok;
                        {error, RenameReason} ->
                            _ = file:delete(Temp),
                            error_message("cannot replace output: ~ts", [file:format_error(RenameReason)])
                    end;
                {error, WriteReason} ->
                    _ = file:delete(Temp),
                    error_message("cannot write output: ~ts", [file:format_error(WriteReason)])
            end;
        {error, OpenReason} ->
            error_message("cannot create temporary output: ~ts", [file:format_error(OpenReason)])
    end.

generate(Module, Exports, Functions, ChunkAtoms, Info) ->
    FunctionKeys = [{Name, Arity} || {function, Name, Arity, _, _} <- Functions],
    OnLoads = [Name || {function, Name, 0, _, Code} <- Functions, lists:member(on_load, Code)],
    OnLoad = case OnLoads of
        [] -> [];
        [Name] -> [<<"onLoad: ">>, string(Name), <<", ">>];
        _ -> unsupported({module, 0}, 0, "multiple on_load functions")
    end,
    put(beam2js_literals, {0, [], #{}}),
    put(beam2js_locations, {1, [], #{}}),
    Body = try
               Functions1 = lists:join(<<",\n">>, [function(Module, F, Exports, FunctionKeys) || F <- Functions]),
               ModuleInfo = module_info_literal(Info, FunctionKeys),
               {Functions1, ModuleInfo}
           catch Class:Reason:Stack ->
               erase(beam2js_literals),
               erase(beam2js_locations),
               erlang:raise(Class, Reason, Stack)
           end,
    {FunctionsBody, ModuleInfoLiteral} = Body,
    {_, Literals, Seen} = erase(beam2js_literals),
    {_, Locations, _} = erase(beam2js_locations),
    %% The atom table lets list_to_existing_atom/1 and friends see every atom
    %% the module's code and literals can produce, as the BEAM loader would.
    Atoms = lists:usort(ChunkAtoms ++ term_atoms(maps:keys(Seen), [])),
    [<<"// Generated by beam2js; runtime ABI 26.\nexport function register(runtime) {\n">>,
     literal_table(lists:reverse(Literals)),
     <<"  runtime.registerModule(26, ">>, string(Module), <<", [\n">>,
     FunctionsBody,
     <<"\n  ], {">>, OnLoad, location_table(lists:reverse(Locations)),
     <<"moduleInfo: rt => ">>, ModuleInfoLiteral, <<", ">>,
     <<"atoms: [">>, lists:join(<<",">>, [string(A) || A <- Atoms]), <<"]});\n}\n">>].

module_atoms(Binary) ->
    case beam_lib:chunks(Binary, [atoms]) of
        {ok, {_, [{atoms, Atoms}]}} -> [Atom || {_, Atom} <- Atoms];
        _ -> []
    end.

term_atoms([], Acc) -> Acc;
term_atoms([Atom | Rest], Acc) when is_atom(Atom) -> term_atoms(Rest, [Atom | Acc]);
term_atoms([Term | Rest], Acc) when is_list(Term) ->
    term_atoms(Rest, term_atoms(improper_elements(Term), Acc));
term_atoms([Term | Rest], Acc) when is_tuple(Term) -> term_atoms(tuple_to_list(Term) ++ Rest, Acc);
term_atoms([Term | Rest], Acc) when is_map(Term) ->
    term_atoms(maps:keys(Term) ++ maps:values(Term) ++ Rest, Acc);
term_atoms([Term | Rest], Acc) when is_function(Term) ->
    {module, Module} = erlang:fun_info(Term, module),
    {name, Name} = erlang:fun_info(Term, name),
    {env, Environment} = erlang:fun_info(Term, env),
    term_atoms(Environment ++ Rest, [Module, Name | Acc]);
term_atoms([_ | Rest], Acc) -> term_atoms(Rest, Acc).

improper_elements([Head | Tail]) -> [Head | improper_elements(Tail)];
improper_elements([]) -> [];
improper_elements(Tail) -> [Tail].

%% Code locations are numbered per module; 0 means "no location".
location_table([]) -> [];
location_table(Locations) ->
    [<<"locations: [">>,
     lists:join(<<",">>, [[<<"[">>, string(File), <<",">>, integer_to_list(Line), <<"]">>] ||
                            {File, Line} <- Locations]),
     <<"], ">>].

%% module_info/1 data that the BEAM loader keeps beside the code.
module_info_literal(Info, FunctionKeys) ->
    #{attributes := Attributes, compile := Compile, md5 := MD5} = Info,
    operand({literal, [{attributes, Attributes}, {compile, Compile}, {md5, MD5},
                       {functions, FunctionKeys}]}, {module, 0}, 0).

raw_chunk(Binary, Name, Default) ->
    case beam_lib:chunks(Binary, [Name]) of
        {ok, {_, [{_, Chunk}]}} when is_binary(Chunk) ->
            try binary_to_term(Chunk) catch error:badarg -> Default end;
        _ -> Default
    end.

module_md5(Binary) ->
    case beam_lib:md5(Binary) of
        {ok, {_, MD5}} -> MD5;
        _ -> <<0:128>>
    end.

location_index({File, Line}) ->
    {Next, Locations, Seen} = get(beam2js_locations),
    case Seen of
        #{{File, Line} := Index} -> Index;
        _ ->
            put(beam2js_locations, {Next + 1, [{File, Line} | Locations], Seen#{{File, Line} => Next}}),
            Next
    end;
location_index(none) -> 0.

%% BEAM attributes a code address to the closest preceding line instruction.
instruction_locations(Instructions) ->
    {Locations, _} = lists:mapfoldl(
        fun({line, [{location, File, Line} | _]}, _) when is_integer(Line) ->
                Index = location_index({File, Line}), {Index, Index};
           ({line, _}, _) -> {0, 0};
           (_, Current) -> {Current, Current}
        end, 0, Instructions),
    Locations.

%% Literals are built once, on first use, and shared like BEAM's literal area.
literal_table([]) -> [];
literal_table(Builders) ->
    [<<"  const literalBuilders = [\n">>,
     lists:join(<<",\n">>, [[<<"    rt => {const s=[];">>, Steps, <<"return s.pop();}">>] || Steps <- Builders]),
     <<"\n  ];\n  const literals = new Array(">>, integer_to_list(length(Builders)),
     <<");\n  const literal = (rt, i) => literals[i] ??= literalBuilders[i](rt);\n">>].

function(Module, {function, Name, Arity, Entry, Instructions}, Exports, FunctionKeys) ->
    Context = {Name, Arity},
    Labels = maps:from_list([{Label, Index} ||
                             {{label, Label}, Index} <- indexed(Instructions)]),
    case maps:find(Entry, Labels) of
        {ok, EntryIndex} ->
            Exported = lists:member({Name, Arity, Entry}, Exports),
            Locations = list_to_tuple(instruction_locations(Instructions)),
            HasLines = lists:any(fun(L) -> L =/= 0 end, tuple_to_list(Locations)),
            put(beam2js_backwards, false),
            {Code0, HasBackwards} = try
                Generated = [{Index, instruction(I, Index, Labels, Module, Context, FunctionKeys)} ||
                               {I, Index} <- indexed(Instructions)],
                {Generated, get(beam2js_backwards)}
            after
                erase(beam2js_backwards)
            end,
            Code = case HasLines of
                true -> annotate_locations(Code0, Locations, basic_block_entries(Code0, Labels));
                false -> Code0
            end,
            Blocks = basic_blocks(Code, Labels),
            [<<"    {name: ">>, string(Name), <<", arity: ">>, integer_to_list(Arity),
             <<", exported: ">>, atom_to_list(Exported), <<", callReductions: true">>,
             <<", run: (rt, x, state, budget, pid) => {\n      let pc = state ? state.pc : ">>,
             integer_to_list(EntryIndex),
             <<";\n      let y = state ? state.y : null;\n      const f = state?.f ?? [];\n">>,
             case HasBackwards of
                 true -> <<"      let backwards = state?.backwards ?? false;\n">>;
                 false -> []
             end,
             <<"      while (true) {\n">>,
             case HasBackwards of
                 true -> <<"        if (backwards) {\n"
                           "          if (budget.remaining <= 0) return {type: 'yield', state: {pc, y, f, backwards}, registers: x};\n"
                           "          budget.remaining--; backwards = false;\n"
                           "        }\n">>;
                 false -> []
             end,
             <<"        switch (pc) {\n">>,
             [block(Block) || Block <- Blocks],
             <<"          default: throw new Error('invalid BEAM program counter');\n">>,
             <<"        }\n      }\n    }}">>];
        error -> unsupported(Context, Entry, "missing entry label")
    end.

indexed(List) -> lists:zip(List, lists:seq(0, length(List) - 1)).

%% Labels and successors of control transfers are entry points, including
%% call continuations and receive timeouts. A next node is an unconditional
%% fallthrough; keeping it structured avoids analyzing generated JavaScript.
basic_blocks(Code, Labels) ->
    basic_blocks(Code, basic_block_entries(Code, Labels), [], []).

basic_block_entries(Code, Labels) ->
    maps:from_list([{Index, true} || Index <-
        [0 | maps:values(Labels)] ++ [Index + 1 || {Index, Body} <- Code,
                                                   not falls_through(Body)]]).

%% Set locations at executable instructions, deferring updates past no-op
%% labels and line markers so only the last location in a run is emitted.
annotate_locations(Code, Locations, Entries) ->
    annotate_locations(Code, Locations, Entries, false, undefined, []).

annotate_locations([], _, _, _, _, Acc) ->
    lists:reverse(Acc);
annotate_locations([{Index, {next, _} = Body} | Rest], Locations, Entries, Pending, Previous, Acc) ->
    annotate_locations(Rest, Locations, Entries, Pending orelse maps:is_key(Index, Entries),
                       Previous, [{Index, Body} | Acc]);
annotate_locations([{Index, Body} | Rest], Locations, Entries, Pending, Previous, Acc) ->
    Location = element(Index + 1, Locations),
    Annotated = case Pending orelse maps:is_key(Index, Entries) orelse Location =/= Previous of
        true -> [<<"budget.line = ">>, integer_to_list(Location), <<"; ">>, Body];
        false -> Body
    end,
    annotate_locations(Rest, Locations, Entries, false, Location, [{Index, Annotated} | Acc]).

basic_blocks([], _, [], Blocks) -> lists:reverse(Blocks);
basic_blocks([], _, Current, Blocks) -> lists:reverse([lists:reverse(Current) | Blocks]);
basic_blocks([{Index, _} = Instruction | Rest], Entries, Current, Blocks) ->
    case Current =/= [] andalso maps:is_key(Index, Entries) of
        true -> basic_blocks(Rest, Entries, [Instruction], [lists:reverse(Current) | Blocks]);
        false -> basic_blocks(Rest, Entries, [Instruction | Current], Blocks)
    end.

falls_through({next, _}) -> true;
falls_through(Body) when is_list(Body), Body =/= [] -> falls_through(lists:last(Body));
falls_through(_) -> false.

block([{Entry, _} | _] = Instructions) ->
    Last = length(Instructions) - 1,
    [<<"          case ">>, integer_to_list(Entry), <<": {\n">>,
     [[<<"            ">>, string:trim(iolist_to_binary(instruction_code(Body, Position =:= Last)), trailing),
       <<"\n">>] ||
         {{Index, Body}, Position} <- indexed(Instructions),
         Position =:= Last orelse Body =/= next(Index)],
     <<"          }\n">>].

instruction_code({next, Index}, true) ->
    [<<"pc = ">>, integer_to_list(Index), <<"; break;">>];
instruction_code({next, _}, false) -> [];
instruction_code(Code, Last) when is_list(Code) ->
    [instruction_code(Part, Last) || Part <- Code];
instruction_code(Code, _) -> Code.

valid_heap_needs(Needs) ->
    valid_heap_needs(Needs, []).

valid_heap_needs([], _) -> true;
valid_heap_needs([{Kind, Count} | Rest], Seen)
  when (Kind =:= words orelse Kind =:= floats orelse Kind =:= funs),
       is_integer(Count), Count >= 0 ->
    not lists:member(Kind, Seen) andalso valid_heap_needs(Rest, [Kind | Seen]);
valid_heap_needs(_, _) -> false.

instruction(Instruction, Index, Labels, Module, Context, FunctionKeys) ->
    case Instruction of
        {label, _} -> next(Index);
        {line, _} -> next(Index);
        on_load -> next(Index);
        nif_start -> next(Index);
        {func_info, {atom, Module}, {atom, Name}, Arity} when Context =:= {Name, Arity} ->
            [<<"rt.raiseFunctionClause(rt.args(x, ">>, integer_to_list(Arity), <<"));">>];
        {case_end, Source} ->
            raise_match(case_clause, Source, Context, Index);
        {'try', {y, Handler}, {f, Target}} ->
            [<<"rt.pushExceptionHandler(pid, {pc: ">>, target(Target, Labels, Context, Index),
             <<", kind: 'try', y}); rt.writeY(y, ">>, integer_to_list(Handler),
             <<", rt.atom('try')); ">>, next(Index)];
        {'catch', {y, Handler}, {f, Target}} ->
            [<<"rt.pushExceptionHandler(pid, {pc: ">>, target(Target, Labels, Context, Index),
             <<", kind: 'catch', y}); rt.writeY(y, ">>, integer_to_list(Handler),
             <<", rt.atom('catch')); ">>, next(Index)];
        try_end ->
            [<<"rt.popExceptionHandler(pid); ">>, next(Index)];
        {try_end, {y, _Handler}} ->
            [<<"rt.popExceptionHandler(pid); ">>, next(Index)];
        {try_case, {y, _Handler}} ->
            [<<"{ const exception = rt.takeException(pid); x[0] = exception[0]; x[1] = exception[1]; x[2] = exception[2]; } ">>, next(Index)];
        {catch_end, {y, _Handler}} ->
            [<<"x[0] = rt.catchEnd(pid, x[0]); ">>, next(Index)];
        {try_case_end, Source} ->
            raise_match(try_clause, Source, Context, Index);
        try_case_end ->
            [<<"rt.raiseError(rt.atom('try_clause'));">>];
        build_stacktrace ->
            [<<"x[0] = rt.buildStacktrace(x[0]); ">>, next(Index)];
        {recv_marker_reserve, Dest} ->
            [write_register(Dest, <<"rt.recvMarkerReserve(pid)">>, Context, Index), next(Index)];
        {recv_marker_bind, Marker, Reference} ->
            [<<"rt.recvMarkerBind(pid, ">>, operand(Marker, Context, Index), <<", ">>,
             operand(Reference, Context, Index), <<"); ">>, next(Index)];
        {recv_marker_clear, Reference} ->
            [<<"rt.recvMarkerClear(pid, ">>, operand(Reference, Context, Index), <<"); ">>, next(Index)];
        {recv_marker_use, Reference} ->
            [<<"rt.recvMarkerUse(pid, ">>, operand(Reference, Context, Index), <<"); ">>, next(Index)];
        {raise, Class, Reason} ->
            [<<"rt.raiseException(">>, operand(Class, Context, Index), <<", ">>,
             operand(Reason, Context, Index), <<");">>];
        raw_raise ->
            [<<"rt.raiseExceptionFromRegisters(x); ">>, next(Index)];
        {badmatch, Source} ->
            raise_match(badmatch, Source, Context, Index);
        if_end ->
            <<"rt.raiseError(rt.atom('if_clause'));">>;
        {move, Source, {x, Dest}} when is_integer(Dest), Dest >= 0, Dest < 1024 ->
            [<<"x[">>, integer_to_list(Dest), <<"] = ">>, operand(Source, Context, Index), <<"; ">>, next(Index)];
        {move, Source, {y, Dest}} when is_integer(Dest), Dest >= 0, Dest < 1024 ->
            [<<"rt.writeY(y, ">>, integer_to_list(Dest), <<", ">>, operand(Source, Context, Index),
             <<"); ">>, next(Index)];
        {swap, Left, Right} ->
            [<<"{ const left = ">>, register_operand(Left, Context, Index),
             <<"; const right = ">>, register_operand(Right, Context, Index), <<"; ">>,
             write_register(Left, <<"right">>, Context, Index),
             write_register(Right, <<"left">>, Context, Index), <<"} ">>, next(Index)];
        {fconv, Source, {fr, Dest}} when is_integer(Dest), Dest >= 0, Dest < 1023 ->
            [<<"{ const value = rt.guardArithmetic('float', ">>, operand(Source, Context, Index),
             <<"); if (value === null) rt.raiseError(rt.atom('badarith')); f[">>,
             integer_to_list(Dest), <<"] = rt.floatValue(value); } ">>, next(Index)];
        {fmove, {fr, Source}, Dest} when is_integer(Source), Source >= 0, Source < 1023 ->
            [write_register(Dest, [<<"rt.float(rt.readF(f, ">>, integer_to_list(Source), <<"))">>],
                            Context, Index), next(Index)];
        {fmove, Source, {fr, Dest}} when is_integer(Dest), Dest >= 0, Dest < 1023 ->
            [<<"f[">>, integer_to_list(Dest), <<"] = rt.floatValue(">>,
             operand(Source, Context, Index), <<"); ">>, next(Index)];
        {bif, Op, {f, 0}, [{fr, Left}, {fr, Right}], {fr, Dest}}
          when (Op =:= fadd orelse Op =:= fsub orelse Op =:= fmul orelse Op =:= fdiv),
               is_integer(Left), Left >= 0, Left < 1023,
               is_integer(Right), Right >= 0, Right < 1023,
               is_integer(Dest), Dest >= 0, Dest < 1023 ->
            Operator = case Op of
                fadd -> <<" + ">>;
                fsub -> <<" - ">>;
                fmul -> <<" * ">>;
                fdiv -> <<" / ">>
            end,
            [<<"{ const result = rt.readF(f, ">>, integer_to_list(Left),
             <<")">>, Operator, <<"rt.readF(f, ">>, integer_to_list(Right),
             <<"); if (!Number.isFinite(result)) rt.raiseError(rt.atom('badarith')); f[">>,
             integer_to_list(Dest), <<"] = result; } ">>, next(Index)];
        {bif, fnegate, {f, 0}, [{fr, Source}], {fr, Dest}}
          when is_integer(Source), Source >= 0, Source < 1023,
               is_integer(Dest), Dest >= 0, Dest < 1023 ->
            [<<"f[">>, integer_to_list(Dest), <<"] = -rt.readF(f, ">>,
             integer_to_list(Source), <<"); ">>, next(Index)];
        {allocate, Size, Live}
          when is_integer(Size), Size >= 0, Size =< 1024,
               is_integer(Live), Live >= 0, Live =< 1024 ->
            [<<"y = rt.allocate(y, ">>, integer_to_list(Size), <<"); ">>, next(Index)];
        {allocate_heap, Size, Words, Live}
          when is_integer(Size), Size >= 0, Size =< 1024, is_integer(Words), Words >= 0,
               is_integer(Live), Live >= 0, Live =< 1024 ->
            [<<"y = rt.allocate(y, ">>, integer_to_list(Size), <<"); ">>, next(Index)];
        {allocate_heap, Size, {alloc, Needs}, Live}
          when is_integer(Size), Size >= 0, Size =< 1024, is_list(Needs),
               is_integer(Live), Live >= 0, Live =< 1024 ->
            case valid_heap_needs(Needs) of
                true -> [<<"y = rt.allocate(y, ">>, integer_to_list(Size), <<"); ">>, next(Index)];
                false -> unsupported(Context, Index, "invalid heap allocation list")
            end;
        {deallocate, Size} when is_integer(Size), Size >= 0, Size =< 1024 ->
            [deallocate(Size), next(Index)];
        {init_yregs, {list, Registers}} when is_list(Registers), Registers =/= [] ->
            init_yregs(Registers, Context, Index);
        {trim, Count, Remaining}
          when is_integer(Count), Count >= 0, Count =< 1024,
               is_integer(Remaining), Remaining >= 0, Remaining =< 1024 ->
            [<<"y = rt.trim(y, ">>, integer_to_list(Count), <<", ">>,
             integer_to_list(Remaining), <<"); ">>, next(Index)];
        {test, Op, {f, Target}, [Left, Right]}
          when Op =:= is_eq_exact; Op =:= is_ne_exact; Op =:= is_eq;
               Op =:= is_ne; Op =:= is_lt; Op =:= is_ge ->
            Condition = comparison(Op, operand(Left, Context, Index), operand(Right, Context, Index)),
            branch(Condition, Target, Index, Labels, Context);
        {test, Op, {f, Target}, [Source]}
          when Op =:= is_integer; Op =:= is_number; Op =:= is_atom; Op =:= is_function;
               Op =:= is_boolean; Op =:= is_float; Op =:= is_nil;
               Op =:= is_list; Op =:= is_nonempty_list; Op =:= is_tuple;
               Op =:= is_binary; Op =:= is_bitstr; Op =:= is_pid; Op =:= is_reference;
               Op =:= is_map; Op =:= is_function ->
            Condition = type_test(Op, Source, Context, Index),
            branch(Condition, Target, Index, Labels, Context);
        {test, test_arity, {f, Target}, [Source, Arity]}
          when is_integer(Arity), Arity >= 0, Arity =< 9007199254740991 ->
            Condition = [<<"rt.tupleSize(">>, operand(Source, Context, Index), <<") === ">>,
                         integer_to_list(Arity)],
            branch(Condition, Target, Index, Labels, Context);
        {test, is_function, {f, Target}, [Source]}
          when is_integer(Target), Target >= 0 ->
            branch(type_test(is_function, Source, Context, Index), Target, Index, Labels, Context);
        {test, is_function2, {f, Target}, [Source, Arity]} ->
            Condition = [<<"rt.isFunctionArity(">>, operand(Source, Context, Index), <<", ">>,
                         operand(Arity, Context, Index), <<") === true">>],
            branch(Condition, Target, Index, Labels, Context);
        {test, has_map_fields, {f, Fail}, Source, {list, Fields}} when is_list(Fields) ->
            has_map_fields(Source, Fail, Fields, Index, Labels, Context);
        {bif, is_function, {f, Target}, [Source, Arity], Dest} ->
            guard_bif(is_function, [Source, Arity], Dest, Target, Index, Labels, Context);
        {test, is_tagged_tuple, {f, Target}, [Source, Arity, {atom, Tag}]}
          when is_integer(Arity), Arity > 0, Arity =< 9007199254740991, is_atom(Tag) ->
            Condition = [<<"(value => rt.isType('is_tuple', value) && rt.tupleSize(value) === ">>,
                         integer_to_list(Arity), <<" && rt.equalExact(rt.tupleElement(value, 1), rt.atom(">>,
                         string(Tag), <<")))(">>, operand(Source, Context, Index), <<")">>],
            branch(Condition, Target, Index, Labels, Context);
        {bif, Op, {f, 0}, [Source], Dest}
          when (Op =:= is_integer orelse Op =:= is_number orelse Op =:= is_atom orelse
                Op =:= is_boolean orelse Op =:= is_float orelse Op =:= is_list orelse
                Op =:= is_tuple orelse Op =:= is_binary orelse Op =:= is_bitstring orelse
                Op =:= is_pid orelse Op =:= is_reference orelse Op =:= is_map orelse
                Op =:= is_function) ->
            Value = [<<"rt.atom(">>, type_test(Op, Source, Context, Index),
                     <<" ? 'true' : 'false')">>],
            [write_register(Dest, Value, Context, Index), next(Index)];
        {bif, Op, {f, Target}, [Key, Map], Dest}
          when Op =:= map_get; Op =:= is_map_key ->
            guard_bif(Op, [Key, Map], Dest, Target, Index, Labels, Context);
        {bif, is_function, {f, 0}, [Source], Dest} ->
            [write_register(Dest, [<<"rt.atom(rt.isType('is_function', ">>, operand(Source, Context, Index), <<") ? 'true' : 'false')">>], Context, Index), next(Index)];
        {bif, is_map, {f, 0}, [Map], Dest} ->
            [write_register(Dest, [<<"rt.atom(rt.isType('is_map', ">>, operand(Map, Context, Index), <<") ? 'true' : 'false')">>], Context, Index), next(Index)];
        {bif, Op, {f, Target}, [Map], Dest}
          when Op =:= map_size ->
            guard_bif(Op, [Map], Dest, Target, Index, Labels, Context);
        {gc_bif, Op, {f, Target}, Live, [Map], Dest}
          when Op =:= map_size, is_integer(Live), Live >= 0, Live =< 1024 ->
            guard_bif(Op, [Map], Dest, Target, Index, Labels, Context);
        {bif, raise, {f, 0}, [RawStack, Reason], _Dest} ->
            [<<"rt.raiseRaw(">>, operand(RawStack, Context, Index), <<", ">>,
             operand(Reason, Context, Index), <<");">>];
        {bif, Op, {f, 0}, [Left, Right], Dest}
          when Op =:= '=:='; Op =:= '=/='; Op =:= '=='; Op =:= '/=';
               Op =:= '<'; Op =:= '>='; Op =:= '>'; Op =:= '=<' ->
            {Test, First, Second} = case Op of
                '=:=' -> {is_eq_exact, Left, Right};
                '=/=' -> {is_ne_exact, Left, Right};
                '==' -> {is_eq, Left, Right};
                '/=' -> {is_ne, Left, Right};
                '<' -> {is_lt, Left, Right};
                '>=' -> {is_ge, Left, Right};
                '>' -> {is_lt, Right, Left};
                '=<' -> {is_ge, Right, Left}
            end,
            Condition = comparison(Test, operand(First, Context, Index), operand(Second, Context, Index)),
            Value = [<<"rt.atom(">>, Condition, <<" ? 'true' : 'false')">>],
            [write_register(Dest, Value, Context, Index), next(Index)];
        {bif, self, nofail, [], Dest} ->
            [write_register(Dest, <<"pid">>, Context, Index), next(Index)];
        {bif, get, {f, 0}, [Source], Dest} ->
            [write_register(Dest, [<<"rt.getProcessDictionary(pid, ">>,
                                   operand(Source, Context, Index), <<")">>],
                            Context, Index), next(Index)];
        send ->
            [<<"x[0] = rt.sendPidMessage(rt.read(x, 0), rt.read(x, 1), false, pid); ">>, next(Index)];
        {loop_rec, {f, Target}, {x, Dest} = Register}
          when is_integer(Dest), Dest >= 0, Dest < 1024 ->
            [<<"{ const message = rt.receiveMessage(pid); if (message === null) { pc = ">>,
             branch_target(Target, Labels, Context, Index), <<"; } else { ">>,
             write_register(Register, <<"message">>, Context, Index),
             <<"pc = ">>, integer_to_list(Index + 1), <<"; } break; }">>];
        {loop_rec_end, {f, Target}} ->
            [<<"rt.advanceMessage(pid); pc = ">>, branch_target(Target, Labels, Context, Index), <<"; break;">>];
        remove_message ->
            [<<"rt.removeMessage(pid); ">>, next(Index)];
        timeout ->
            [<<"rt.timeoutMessage(pid); ">>, next(Index)];
        {wait, {f, Target}} ->
            [<<"return {type: 'wait', state: {pc: ">>, target(Target, Labels, Context, Index),
             <<", y, f}, registers: x};">>];
        {wait_timeout, {f, Target}, Time} ->
            [<<"return {type: 'wait_timeout', state: {pc: ">>, target(Target, Labels, Context, Index),
             <<", y, f}, timeoutPc: ">>, integer_to_list(Index + 1), <<", timeout: ">>,
             operand(Time, Context, Index), <<", registers: x};">>];
        {bif, Op, {f, Target}, [Source], Dest}
          when Op =:= hd; Op =:= tl; Op =:= tuple_size; Op =:= 'not' ->
            guard_bif(Op, [Source], Dest, Target, Index, Labels, Context);
        {bif, Op, {f, Target}, [Left, Right], Dest}
          when Op =:= 'and'; Op =:= 'or'; Op =:= 'xor' ->
            guard_bif(Op, [Left, Right], Dest, Target, Index, Labels, Context);
        {bif, element, {f, Target}, [Position, Source], Dest} ->
            guard_bif(element, [Position, Source], Dest, Target, Index, Labels, Context);
        {gc_bif, Op, {f, Target}, Live, [Source], Dest}
          when (Op =:= length orelse Op =:= bit_size orelse Op =:= byte_size orelse Op =:= 'bnot' orelse
                Op =:= '-' orelse Op =:= abs orelse Op =:= trunc orelse Op =:= round orelse
                Op =:= floor orelse Op =:= ceil orelse Op =:= float),
               is_integer(Live), Live >= 0, Live =< 1024 ->
            guard_bif(Op, [Source], Dest, Target, Index, Labels, Context);
        {gc_bif, Op, {f, Target}, Live, [Left, Right], Dest}
          when (Op =:= binary_part orelse Op =:= 'band' orelse Op =:= 'bor' orelse Op =:= 'bxor' orelse
                Op =:= 'div' orelse Op =:= 'rem' orelse Op =:= '+' orelse Op =:= '-' orelse
                Op =:= '*' orelse Op =:= '/'),
               is_integer(Live), Live >= 0, Live =< 1024 ->
            guard_bif(Op, [Left, Right], Dest, Target, Index, Labels, Context);
        {gc_bif, binary_part, {f, Target}, Live, [Source, Position, Length], Dest}
          when is_integer(Live), Live >= 0, Live =< 1024 ->
            guard_bif(binary_part, [Source, Position, Length], Dest, Target, Index, Labels, Context);
        {test_heap, Words, Live}
          when is_integer(Words), Words >= 0, is_integer(Live), Live >= 0, Live =< 1024 ->
            next(Index);
        {test_heap, {alloc, Needs}, Live}
          when is_list(Needs), is_integer(Live), Live >= 0, Live =< 1024 ->
            case valid_heap_needs(Needs) of
                true -> next(Index);
                false -> unsupported(Context, Index, "invalid heap allocation list")
            end;
        {put_list, Head, Tail, Dest} ->
            Value = [<<"rt.cons(">>, operand(Head, Context, Index), <<", ">>,
                     operand(Tail, Context, Index), <<")">>],
            [write_register(Dest, Value, Context, Index), next(Index)];
        {get_hd, Source, Dest} ->
            Value = [<<"rt.listHead(">>, operand(Source, Context, Index), <<")">>],
            [write_register(Dest, Value, Context, Index), next(Index)];
        {get_tl, Source, Dest} ->
            Value = [<<"rt.listTail(">>, operand(Source, Context, Index), <<")">>],
            [write_register(Dest, Value, Context, Index), next(Index)];
        {get_list, Source, Head, Tail} when Head =/= Tail ->
            [<<"{ const list = ">>, operand(Source, Context, Index), <<"; ">>,
             write_register(Head, <<"rt.listHead(list)">>, Context, Index),
             write_register(Tail, <<"rt.listTail(list)">>, Context, Index),
             <<"} ">>, next(Index)];
        {put_tuple2, Dest, {list, Elements}} when is_list(Elements) ->
            Value = [<<"rt.tuple([">>,
                     lists:join(<<", ">>, [operand(E, Context, Index) || E <- Elements]),
                     <<"])">>],
            [write_register(Dest, Value, Context, Index), next(Index)];
        {make_fun3, {Module, Name, Arity}, _OldIndex, _Dst, Source, {list, Environment}}
          when is_integer(Arity), Arity >= 0, is_list(Environment) ->
            [write_register(Source, [<<"rt.makeFun(">>, string(Module), <<", ">>, string(Name), <<", ">>,
                                     integer_to_list(Arity), <<", [">>,
                                     lists:join(<<", ">>, [operand(E, Context, Index) || E <- Environment]),
                                     <<"])">>], Context, Index), next(Index)];
        {make_fun3, {Module, Name, Arity}, _OldIndex, _Dst, {x, Dest}, {list, Environment}}
          when is_integer(Arity), Arity >= 0, is_list(Environment) ->
            [write_register({x, Dest}, [<<"rt.makeFun(">>, string(Module), <<", ">>, string(Name), <<", ">>,
                                         integer_to_list(Arity), <<", [">>,
                                         lists:join(<<", ">>, [operand(E, Context, Index) || E <- Environment]),
                                         <<"])">>], Context, Index), next(Index)];
        {call_fun, Arity}
          when is_integer(Arity), Arity >= 0, Arity < 1024 ->
            [<<"return {type: 'fun_call', fun: rt.read(x, ">>, integer_to_list(Arity), <<"), args: rt.args(x, ">>, integer_to_list(Arity), <<"), state: {pc: ">>, integer_to_list(Index + 1), <<", y}, y: y};">>];
        %% The tag only tells the loader whether Func is known to be a fun of
        %% the right arity; the runtime checks it either way.
        {call_fun2, _Tag, Arity, Func}
          when is_integer(Arity), Arity >= 0, Arity < 1024 ->
            [<<"return {type: 'fun_call', fun: ">>, operand(Func, Context, Index),
             <<", args: rt.args(x, ">>, integer_to_list(Arity), <<"), state: {pc: ">>,
             integer_to_list(Index + 1), <<", y}};">>];
        {MapOp, {f, Fail}, Source, Dest, Size, {list, Pairs}}
          when (MapOp =:= put_map_assoc orelse MapOp =:= put_map_exact),
               is_integer(Size), Size >= 0, is_list(Pairs) ->
            put_map(MapOp, Fail, Source, Dest, Pairs, Index, Labels, Context);
        {has_map_fields, {f, Fail}, Source, {list, Fields}}
          when is_list(Fields) ->
            has_map_fields(Source, Fail, Fields, Index, Labels, Context);
        {get_map_elements, {f, Fail}, Source, {list, Fields}}
          when is_list(Fields) ->
            get_map_elements(Source, Fail, Fields, Index, Labels, Context);
        {get_tuple_element, Source, Element, Dest}
          when is_integer(Element), Element >= 0, Element < 9007199254740991 ->
            Value = [<<"rt.tupleElement(">>, operand(Source, Context, Index),
                     <<", ">>, integer_to_list(Element + 1), <<")">>],
            [write_register(Dest, Value, Context, Index), next(Index)];
        {select_val, Source, {f, Fail}, {list, Choices}} when is_list(Choices) ->
            selection(value, Source, Fail, Choices, Labels, Context, Index);
        {select_tuple_arity, Source, {f, Fail}, {list, Choices}} when is_list(Choices) ->
            selection(arity, Source, Fail, Choices, Labels, Context, Index);
        {jump, {f, Target}} ->
            [<<"pc = ">>, branch_target(Target, Labels, Context, Index), <<"; break;">>];
        {call, Arity, {Module, Name, Arity}} when is_integer(Arity), Arity >= 0, Arity =< 255 ->
            case lists:member({Name, Arity}, FunctionKeys) of
                true -> call(Module, Name, Arity, false, Index);
                false -> unsupported(Context, Index, "unknown local function")
            end;
        {call_ext, Arity, {extfunc, ExtModule, Name, Arity}}
          when is_integer(Arity), Arity >= 0, Arity =< 255 ->
            call(ExtModule, Name, Arity, true, Index);
        {call_last, Arity, {Module, Name, Arity}, Size}
          when is_integer(Arity), Arity >= 0, Arity =< 255,
               is_integer(Size), Size >= 0, Size =< 1024 ->
            case lists:member({Name, Arity}, FunctionKeys) of
                true -> [deallocate(Size), tail_call(Module, Name, Arity, false)];
                false -> unsupported(Context, Index, "unknown local function")
            end;
        {call_ext_last, Arity, {extfunc, ExtModule, Name, Arity}, Size}
          when is_integer(Arity), Arity >= 0, Arity =< 255,
               is_integer(Size), Size >= 0, Size =< 1024 ->
            [deallocate(Size), tail_call(ExtModule, Name, Arity, true)];
        {call_only, Arity, {Module, Name, Arity}} when is_integer(Arity), Arity >= 0, Arity =< 255 ->
            case lists:member({Name, Arity}, FunctionKeys) of
                true -> tail_call(Module, Name, Arity, false);
                false -> unsupported(Context, Index, "unknown local function")
            end;
        {call_ext_only, Arity, {extfunc, ExtModule, Name, Arity}}
          when is_integer(Arity), Arity >= 0, Arity =< 255 ->
            tail_call(ExtModule, Name, Arity, true);
        {apply, Arity} when is_integer(Arity), Arity >= 0, Arity =< 255 ->
            [<<"if (y === null) throw new Error('call without allocated stack frame'); ">>,
             <<"return {type: 'call', module: 'erlang', name: 'apply', args: ">>, apply_args(Arity),
             <<", external: true, state: {pc: ">>, integer_to_list(Index + 1), <<", y}};">>];
        {apply_last, Arity, Size}
          when is_integer(Arity), Arity >= 0, Arity =< 255,
               is_integer(Size), Size >= 0, Size =< 1024 ->
            [deallocate(Size),
             <<"return {type: 'tail', module: 'erlang', name: 'apply', args: ">>, apply_args(Arity),
             <<", external: true};">>];
        return -> <<"if (y !== null) throw new Error('return with allocated stack frame'); return {type: 'return', value: rt.read(x, 0)};">>;
        _ ->
            case binary_instruction(Instruction, Index, Labels, Context) of
                false -> other_instruction(Instruction, Index, Labels, Context);
                Code -> Code
            end
    end.

other_instruction({update_record, {atom, _Hint}, Size, Source, Dest, {list, Updates}}, Index, _Labels, Context)
  when is_integer(Size), is_list(Updates) ->
    Pairs = [[<<"[">>, integer_to_list(Position), <<", ">>, operand(Value, Context, Index), <<"]">>] ||
                {Position, Value} <- pairs(Updates), is_integer(Position)],
    case length(Pairs) * 2 =:= length(Updates) of
        true ->
            [write_register(Dest, [<<"rt.updateRecord(">>, operand(Source, Context, Index), <<", [">>,
                                   lists:join(<<", ">>, Pairs), <<"])">>], Context, Index), next(Index)];
        false -> unsupported(Context, Index, "invalid update_record list")
    end;
other_instruction({badrecord, Source}, Index, _Labels, Context) ->
    raise_match(badrecord, Source, Context, Index);
%% OTP 29 native records: the runtime has none, so the test always fails.
other_instruction({test, is_record, {f, Target}, _Source}, Index, Labels, Context) ->
    branch(<<"false">>, Target, Index, Labels, Context);
other_instruction({test, is_port, {f, Target}, [Source]}, Index, Labels, Context) ->
    branch(type_test(is_port, Source, Context, Index), Target, Index, Labels, Context);
other_instruction({bif, Name, nofail, Args, Dest}, Index, Labels, Context) when is_list(Args) ->
    generic_bif(Name, Args, Dest, 0, Index, Labels, Context);
other_instruction({bif, Name, {f, Target}, Args, Dest}, Index, Labels, Context) when is_list(Args) ->
    generic_bif(Name, Args, Dest, Target, Index, Labels, Context);
other_instruction({gc_bif, Name, {f, Target}, Live, Args, Dest}, Index, Labels, Context)
  when is_integer(Live), Live >= 0, Live =< 1024, is_list(Args) ->
    generic_bif(Name, Args, Dest, Target, Index, Labels, Context);
other_instruction(Instruction, Index, _Labels, Context) ->
    unsupported(Context, Index, io_lib:format("unsupported instruction ~tp", [Instruction])).

%% Any other guard BIF runs through the runtime's BIF table. With a fail
%% label, every exception jumps there instead of propagating.
generic_bif(Name, Args, _Dest, _Target, Index, _Labels, Context)
  when Name =:= fadd; Name =:= fsub; Name =:= fmul; Name =:= fdiv; Name =:= fnegate ->
    unsupported(Context, Index, io_lib:format("unsupported instruction ~tp", [{bif, Name, Args}]));
generic_bif(Name, Args, Dest, Target, Index, Labels, Context) when is_atom(Name) ->
    Values = [<<"[">>, lists:join(<<", ">>, [operand(A, Context, Index) || A <- Args]), <<"]">>],
    case Target of
        0 ->
            [write_register(Dest, [<<"rt.callBif(">>, string(Name), <<", ">>, Values, <<", pid)">>],
                            Context, Index), next(Index)];
        _ ->
            [<<"{ const result = rt.guardBif(">>, string(Name), <<", ">>, Values,
             <<", pid); if (result === null) { pc = ">>, branch_target(Target, Labels, Context, Index),
             <<"; } else { ">>, write_register(Dest, <<"result">>, Context, Index),
             <<"pc = ">>, integer_to_list(Index + 1), <<"; } break; }">>]
    end.

put_map(Op, Fail, Source, Dest, Pairs, Index, Labels, Context) ->
    Entries = lists:join(<<", ">>, [[<<"[">>, operand(K, Context, Index), <<", ">>,
                                   operand(V, Context, Index), <<"]">>] || {K, V} <- pairs(Pairs)]),
    Method = case Op of
        put_map_assoc -> <<"mapPut">>;
        put_map_exact -> <<"mapPutExact">>
    end,
    Value = [<<"rt.">>, Method, <<"(source, entries)">>],
    Store = write_register(Dest, Value, Context, Index),
    Body = case Fail of
        0 -> [Store, <<" } ">>, next(Index)];
        _ ->
            Check = case Op of
                put_map_assoc -> <<"true">>;
                put_map_exact -> <<"entries.every(([key]) => rt.mapGet(source, key) !== null)">>
            end,
            [<<"if (!rt.isType('is_map', source) || !(">>, Check, <<")) { pc = ">>,
             branch_target(Fail, Labels, Context, Index), <<"; } else { ">>, Store, <<"pc = ">>,
             integer_to_list(Index + 1), <<"; } break; }">>]
    end,
    [<<"{ const source = ">>, operand(Source, Context, Index),
     <<"; const entries = [">>, Entries, <<"]; ">>, Body].

%% Binary syntax. A match context lives in a register; commands that fail
%% jump to the fail label.
binary_instruction({test, bs_start_match3, {f, Target}, _Live, [Source], Dest}, Index, Labels, Context) ->
    start_match(Source, Dest, Target, Index, Labels, Context);
binary_instruction({bs_start_match4, {f, Target}, _Live, Source, Dest}, Index, Labels, Context) ->
    start_match(Source, Dest, Target, Index, Labels, Context);
binary_instruction({bs_start_match4, {atom, _}, _Live, Source, Dest}, Index, _Labels, Context) ->
    [write_register(Dest, [<<"rt.bsStartMatch(">>, operand(Source, Context, Index), <<")">>],
                    Context, Index), next(Index)];
binary_instruction({bs_match, {f, Target}, Ctx, {commands, Commands}}, Index, Labels, Context)
  when is_list(Commands) ->
    Steps = [match_command(C, Target, Index, Labels, Context) || C <- Commands],
    [<<"{ const ctx = ">>, operand(Ctx, Context, Index), <<"; ">>, Steps,
     next(Index), <<" }">>];
binary_instruction({bs_get_position, Ctx, Dest, _Live}, Index, _Labels, Context) ->
    [write_register(Dest, [<<"rt.bsGetPosition(">>, operand(Ctx, Context, Index), <<")">>],
                    Context, Index), next(Index)];
binary_instruction({bs_set_position, Ctx, Position}, Index, _Labels, Context) ->
    [<<"rt.bsSetPosition(">>, operand(Ctx, Context, Index), <<", ">>,
     operand(Position, Context, Index), <<"); ">>, next(Index)];
binary_instruction({bs_get_tail, Ctx, Dest, _Live}, Index, _Labels, Context) ->
    [write_register(Dest, [<<"rt.bsGetTail(">>, operand(Ctx, Context, Index), <<")">>],
                    Context, Index), next(Index)];
%% x0 holds a size hint in bytes; the result is an empty binary to append to.
binary_instruction(bs_init_writable, Index, _Labels, _Context) ->
    [<<"x[0] = rt.bsInitWritable(rt.read(x, 0)); ">>, next(Index)];
binary_instruction({test, Op, {f, Target}, _Live, [Ctx, Size, Unit, Flags], Dest}, Index, Labels, Context)
  when (Op =:= bs_get_integer2 orelse Op =:= bs_get_binary2 orelse Op =:= bs_get_float2),
       is_integer(Unit) ->
    Call = case Op of
        bs_get_integer2 -> [<<"rt.bsGetInteger(ctx, ">>, size_operand(Size, Context, Index), <<", ">>,
                            integer_to_list(Unit), <<", ">>, flags(Flags), <<")">>];
        bs_get_float2 -> [<<"rt.bsGetFloat(ctx, ">>, size_operand(Size, Context, Index), <<", ">>,
                          integer_to_list(Unit), <<", ">>, flags(Flags), <<")">>];
        bs_get_binary2 -> [<<"rt.bsGetBinary(ctx, ">>, size_operand(Size, Context, Index), <<", ">>,
                           integer_to_list(Unit), <<")">>]
    end,
    [<<"{ const ctx = ">>, operand(Ctx, Context, Index), <<"; const result = ">>, Call,
     <<"; if (result === null) { pc = ">>, branch_target(Target, Labels, Context, Index), <<"; } else { ">>,
     write_register(Dest, <<"result">>, Context, Index), <<"pc = ">>, integer_to_list(Index + 1),
     <<"; } break; }">>];
binary_instruction({test, Op, {f, Target}, _Live, [Ctx, Flags], Dest}, Index, Labels, Context)
  when Op =:= bs_get_utf8; Op =:= bs_get_utf16; Op =:= bs_get_utf32 ->
    get_utf(Op, Ctx, Flags, Dest, Target, Index, Labels, Context);
binary_instruction({test, Op, {f, Target}, [Ctx, _Live, Flags, Dest]}, Index, Labels, Context)
  when Op =:= bs_get_utf8; Op =:= bs_get_utf16; Op =:= bs_get_utf32 ->
    get_utf(Op, Ctx, Flags, Dest, Target, Index, Labels, Context);
binary_instruction({test, bs_skip_bits2, {f, Target}, [Ctx, Size, Unit, _Flags]}, Index, Labels, Context)
  when is_integer(Unit) ->
    branch([<<"rt.bsSkipBits(">>, operand(Ctx, Context, Index), <<", ">>,
            size_operand(Size, Context, Index), <<", ">>, integer_to_list(Unit), <<")">>],
           Target, Index, Labels, Context);
binary_instruction({test, Op, {f, Target}, [Ctx, _Live, Flags]}, Index, Labels, Context)
  when Op =:= bs_skip_utf8; Op =:= bs_skip_utf16; Op =:= bs_skip_utf32 ->
    branch([<<"rt.bsGetUtf(">>, operand(Ctx, Context, Index), <<", ">>, utf_type(Op), <<", ">>,
            flags(Flags), <<") !== null">>], Target, Index, Labels, Context);
binary_instruction({test, bs_match_string, {f, Target}, [Ctx, Bits, String]}, Index, Labels, Context)
  when is_integer(Bits) ->
    Bin = case String of
        {string, B} -> B;
        B -> B
    end,
    branch([<<"rt.bsMatchString(">>, operand(Ctx, Context, Index), <<", ">>, integer_to_list(Bits),
            <<", ">>, byte_array(Bin), <<")">>], Target, Index, Labels, Context);
binary_instruction({bs_create_bin, {f, Target}, _Alloc, _Live, _Unit, Dest, {list, Segments}},
                   Index, Labels, Context) when is_list(Segments) ->
    Specs = create_segments(Segments, Context, Index),
    Failure = case Target of
        0 -> <<"rt.bsCreateFailed();">>;
        _ -> [<<"pc = ">>, branch_target(Target, Labels, Context, Index), <<";">>]
    end,
    [<<"{ const result = rt.bsCreate([">>, lists:join(<<", ">>, Specs),
     <<"]); if (result === null) { ">>, Failure, <<" } else { ">>,
     write_register(Dest, <<"result">>, Context, Index), <<"pc = ">>, integer_to_list(Index + 1),
     <<"; } break; }">>];
binary_instruction(_, _, _, _) ->
    false.

start_match(Source, Dest, Target, Index, Labels, Context) ->
    [<<"{ const result = rt.bsStartMatch(">>, operand(Source, Context, Index),
     <<"); if (result === null) { pc = ">>, branch_target(Target, Labels, Context, Index),
     <<"; } else { ">>, write_register(Dest, <<"result">>, Context, Index),
     <<"pc = ">>, integer_to_list(Index + 1), <<"; } break; }">>].

get_utf(Op, Ctx, Flags, Dest, Target, Index, Labels, Context) ->
    [<<"{ const result = rt.bsGetUtf(">>, operand(Ctx, Context, Index), <<", ">>, utf_type(Op), <<", ">>,
     flags(Flags), <<"); if (result === null) { pc = ">>, branch_target(Target, Labels, Context, Index),
     <<"; } else { ">>, write_register(Dest, <<"result">>, Context, Index), <<"pc = ">>,
     integer_to_list(Index + 1), <<"; } break; }">>].

utf_type(Op) ->
    case Op of
        _ when Op =:= bs_get_utf8; Op =:= bs_skip_utf8 -> <<"'utf8'">>;
        _ when Op =:= bs_get_utf16; Op =:= bs_skip_utf16 -> <<"'utf16'">>;
        _ when Op =:= bs_get_utf32; Op =:= bs_skip_utf32 -> <<"'utf32'">>
    end.

match_command({ensure_at_least, Bits, Unit}, Target, Index, Labels, Context)
  when is_integer(Bits), is_integer(Unit) ->
    match_check([<<"rt.bsEnsureAtLeast(ctx, ">>, integer_to_list(Bits), <<", ">>,
                 integer_to_list(Unit), <<")">>], Target, Index, Labels, Context);
match_command({ensure_exactly, Bits}, Target, Index, Labels, Context) when is_integer(Bits) ->
    match_check([<<"rt.bsEnsureExactly(ctx, ">>, integer_to_list(Bits), <<")">>],
                Target, Index, Labels, Context);
match_command({integer, _Live, Flags, Size, Unit, Dest}, _Target, Index, _Labels, Context)
  when is_integer(Size), is_integer(Unit) ->
    write_register(Dest, [<<"rt.bsReadInteger(ctx, ">>, integer_to_list(Size * Unit), <<", ">>,
                          flags(Flags), <<")">>], Context, Index);
match_command({binary, _Live, _Flags, Size, Unit, Dest}, _Target, Index, _Labels, Context)
  when is_integer(Size), is_integer(Unit) ->
    write_register(Dest, [<<"rt.bsReadBinary(ctx, ">>, integer_to_list(Size * Unit), <<")">>],
                   Context, Index);
match_command({skip, Bits}, _Target, _Index, _Labels, _Context) when is_integer(Bits) ->
    [<<"rt.bsSkip(ctx, ">>, integer_to_list(Bits), <<"); ">>];
match_command({get_tail, _Live, _Unit, Dest}, _Target, Index, _Labels, Context) ->
    write_register(Dest, <<"rt.bsGetTail(ctx)">>, Context, Index);
match_command({'=:=', nil, Size, Value}, Target, Index, Labels, Context)
  when is_integer(Size), is_integer(Value) ->
    match_check([<<"rt.bsReadInteger(ctx, ">>, integer_to_list(Size), <<", 0) === ">>,
                 integer_to_list(Value), <<"n">>], Target, Index, Labels, Context);
match_command(Command, _Target, Index, _Labels, Context) ->
    unsupported(Context, Index, io_lib:format("unsupported bs_match command ~tp", [Command])).

match_check(Condition, Target, Index, Labels, Context) ->
    [<<"if (!(">>, Condition, <<")) { pc = ">>, branch_target(Target, Labels, Context, Index),
     <<"; break; } ">>].

create_segments([{atom, Type}, Seg, Unit, Flags, Source, Size | Rest], Context, Index)
  when is_integer(Unit) ->
    Value = case Source of
        {string, Bin} when is_binary(Bin) -> [<<"rt.bitstring(">>, byte_array(Bin), <<", ">>,
                                              integer_to_list(bit_size(Bin)), <<")">>];
        _ -> operand(Source, Context, Index)
    end,
    Spec = [<<"['">>, atom_to_list(Type), <<"', ">>, integer_to_list(Unit), <<", ">>, flags(Flags),
            <<", ">>, Value, <<", ">>, size_operand(Size, Context, Index), <<", ">>,
            segment_number(Seg), <<"]">>],
    [Spec | create_segments(Rest, Context, Index)];
create_segments([], _, _) -> [];
create_segments(Other, Context, Index) ->
    unsupported(Context, Index, io_lib:format("invalid bs_create_bin segments ~tp", [Other])).

segment_number({integer, N}) -> integer_to_list(N);
segment_number(N) when is_integer(N) -> integer_to_list(N);
segment_number(_) -> <<"0">>.

size_operand({atom, all}, _, _) -> <<"'all'">>;
size_operand({atom, undefined}, _, _) -> <<"null">>;
size_operand(Size, Context, Index) -> operand(Size, Context, Index).

%% Field flags as a bitmask: 1 = signed, 2 = little-endian (native counts
%% as little-endian, matching JavaScript hosts).
flags({literal, Flags}) -> flags(Flags);
flags({field_flags, Flags}) -> flags(Flags);
flags(nil) -> <<"0">>;
flags(Flags) when is_list(Flags) ->
    Mask = lists:foldl(fun(signed, M) -> M bor 1;
                          (little, M) -> M bor 2;
                          (native, M) -> M bor 2;
                          (_, M) -> M
                       end, 0, Flags),
    integer_to_list(Mask);
flags(Flags) when is_integer(Flags) ->
    Mask = (case Flags band 16#04 of 0 -> 0; _ -> 1 end) bor
           (case Flags band 16#12 of 0 -> 0; _ -> 2 end),
    integer_to_list(Mask).

byte_array(Bin) when is_bitstring(Bin) ->
    Padding = (8 - bit_size(Bin) rem 8) rem 8,
    [<<"[">>, lists:join(<<",">>, [integer_to_list(B) || B <- binary_to_list(<<Bin/bitstring, 0:Padding>>)]),
     <<"]">>].

next(Index) -> {next, Index + 1}.

raise_match(Reason, Source, Context, Index) ->
    [<<"rt.raiseError(rt.tuple([rt.atom(">>, string(Reason), <<"), ">>,
     operand(Source, Context, Index), <<"]));">>].

type_test(Op, Source, Context, Index) ->
    [<<"rt.isType(">>, string(Op), <<", ">>, operand(Source, Context, Index), <<")">>].

guard_bif(Op, Sources, Dest, Target, Index, Labels, Context) ->
    Values = [operand(Source, Context, Index) || Source <- Sources],
    {Declarations, Condition, Result} = case {Op, Values} of
        {ListTuple, _} when ListTuple =:= hd; ListTuple =:= tl; ListTuple =:= length;
                            ListTuple =:= tuple_size; ListTuple =:= element ->
            {[<<"const result = rt.guardListTuple(">>, string(ListTuple), <<", ">>,
              lists:join(<<", ">>, Values), <<"); ">>],
             <<"result !== null">>, <<"result">>};
        {'not', [Value]} ->
            {[<<"const value = ">>, Value, <<"; ">>],
             <<"rt.isType('is_boolean', value)">>,
             <<"rt.atom(value === rt.atom('false') ? 'true' : 'false')">>};
        {Boolean, [Left, Right]} when Boolean =:= 'and'; Boolean =:= 'or'; Boolean =:= 'xor' ->
            Expression = case Boolean of
                'and' -> <<"left === rt.atom('true') && right === rt.atom('true')">>;
                'or' -> <<"left === rt.atom('true') || right === rt.atom('true')">>;
                'xor' -> <<"left !== right">>
            end,
            {[<<"const left = ">>, Left, <<"; const right = ">>, Right, <<"; ">>],
             <<"rt.isType('is_boolean', left) && rt.isType('is_boolean', right)">>,
             [<<"rt.atom(">>, Expression, <<" ? 'true' : 'false')">>]};
        {map_get, [Key, Map]} ->
            {[<<"const map = ">>, Map, <<"; const value = rt.isType('is_map', map) ? rt.mapGet(map, ">>,
              Key, <<") : null; ">>],
             <<"value !== null">>, <<"value">>};
        {is_map_key, [Key, Map]} ->
            {[<<"const value = rt.isType('is_map', ">>, Map, <<") ? rt.mapGet(">>,
              Map, <<", ">>, Key, <<") : null; ">>],
             [<<"rt.isType('is_map', ">>, Map, <<")">>],
             <<"rt.atom(value !== null ? 'true' : 'false')">>};
        {map_size, [Map]} ->
            {[<<"const result = rt.isType('is_map', ">>, Map, <<") ? rt.mapSize(">>, Map, <<") : null; ">>],
             <<"result !== null">>, <<"result">>};
        {is_map, [Map]} ->
            {[<<"const result = rt.isType('is_map', ">>, Map, <<"); ">>],
             <<"true">>, <<"rt.atom(result ? 'true' : 'false')">>};
        {is_function, [Fun, Arity]} ->
            {[<<"const result = rt.isFunctionArity(">>, Fun, <<", ">>, Arity, <<"); ">>],
             <<"result !== null">>, <<"rt.atom(result ? 'true' : 'false')">>};
        {'bnot', [Value]} ->
            {[<<"const value = ">>, Value, <<"; const result = typeof value !== 'bigint' ? null : value < rt.smallLimit && value > -rt.smallLimit ? ~value : rt.bigIntegerOp('bnot', value); ">>],
             <<"result !== null">>, <<"result">>};
        {Bitstring, _} when Bitstring =:= bit_size; Bitstring =:= byte_size; Bitstring =:= binary_part ->
            {[<<"const result = rt.guardBitstringBif(">>, string(Bitstring), <<", ">>,
              lists:join(<<", ">>, Values), <<"); ">>],
             <<"result !== null">>, <<"result">>};
        {'-', [Value]} ->
            {[<<"const result = rt.guardArithmetic('neg', ">>, Value, <<"); ">>],
             <<"result !== null">>, <<"result">>};
        {Unary, [Value]} when Unary =:= abs; Unary =:= trunc; Unary =:= round;
                              Unary =:= floor; Unary =:= ceil; Unary =:= float ->
            {[<<"const result = rt.guardArithmetic(">>, string(Unary), <<", ">>, Value, <<"); ">>],
             <<"result !== null">>, <<"result">>};
        {Arithmetic, [Left, Right]}
          when Arithmetic =:= '+'; Arithmetic =:= '-'; Arithmetic =:= '*'; Arithmetic =:= '/' ->
            {[<<"const result = rt.guardArithmetic(">>, string(Arithmetic), <<", ">>, Left,
              <<", ">>, Right, <<"); ">>],
             <<"result !== null">>, <<"result">>};
        {IntegerOp, [Left, Right]}
          when IntegerOp =:= 'band'; IntegerOp =:= 'bor'; IntegerOp =:= 'bxor';
               IntegerOp =:= 'div'; IntegerOp =:= 'rem' ->
            {Operator, Nonzero} = case IntegerOp of
                'band' -> {<<" & ">>, <<>>};
                'bor' -> {<<" | ">>, <<>>};
                'bxor' -> {<<" ^ ">>, <<" && rt.checkInteger(left ^ right) !== null">>};
                'div' -> {<<" / ">>, <<" && right !== 0n">>};
                'rem' -> {<<" % ">>, <<" && right !== 0n">>}
            end,
            {[<<"const left = ">>, Left, <<"; const right = ">>, Right, <<"; ">>],
             [<<"typeof left === 'bigint' && typeof right === 'bigint'">>, Nonzero],
             [<<"(left < rt.smallLimit && left > -rt.smallLimit && right < rt.smallLimit && right > -rt.smallLimit ? left">>,
              Operator, <<"right : rt.bigIntegerOp(">>, string(IntegerOp), <<", left, right))">>]}
    end,
    Failure = case {Op, Target} of
        {FailureOp, 0} when FailureOp =:= '+'; FailureOp =:= '-';
                            FailureOp =:= '*'; FailureOp =:= '/';
                            FailureOp =:= 'div'; FailureOp =:= 'rem';
                            FailureOp =:= 'band'; FailureOp =:= 'bor';
                            FailureOp =:= 'bxor'; FailureOp =:= 'bnot' ->
            [<<"rt.callBif(">>, string(Op), <<", [">>, lists:join(<<", ">>, Values), <<"], pid);">>];
        {MapOp, 0} when MapOp =:= map_get; MapOp =:= is_map_key; MapOp =:= map_size ->
            [<<"rt.callBif(">>, string(MapOp), <<", [">>, lists:join(<<", ">>, Values), <<"], pid);">>];
        {FailureOp, 0} when FailureOp =:= hd; FailureOp =:= tl; FailureOp =:= length;
                            FailureOp =:= tuple_size; FailureOp =:= element;
                            FailureOp =:= abs; FailureOp =:= trunc; FailureOp =:= round;
                            FailureOp =:= floor; FailureOp =:= ceil; FailureOp =:= float;
                            FailureOp =:= bit_size; FailureOp =:= byte_size;
                            FailureOp =:= binary_part; FailureOp =:= 'not';
                            FailureOp =:= is_function;
                            FailureOp =:= 'and'; FailureOp =:= 'or'; FailureOp =:= 'xor' ->
            [<<"rt.callBif(">>, string(Op), <<", [">>, lists:join(<<", ">>, Values), <<"], pid);">>];
        _ -> [<<"pc = ">>, branch_target(Target, Labels, Context, Index), <<";">>]
    end,
    [<<"{ ">>, Declarations, <<"if (">>, Condition, <<") { ">>,
     write_register(Dest, Result, Context, Index),
     <<"pc = ">>, integer_to_list(Index + 1), <<"; } else { ">>,
     Failure, <<" } break; }">>].

pairs(List) -> pairs(List, []).
pairs([], Acc) -> lists:reverse(Acc);
pairs([Key, Value | Rest], Acc) -> pairs(Rest, [{Key, Value} | Acc]).

has_map_fields(Source, Fail, Fields, Index, Labels, Context) ->
    Checks = [[<<"rt.mapGet(">>, operand(Source, Context, Index), <<", ">>,
               operand(Key, Context, Index), <<") !== null">>] || Key <- Fields],
    [<<"{ if (">>, lists:join(<<" && ">>, Checks), <<") { pc = ">>,
     integer_to_list(Index + 1), <<"; } else { pc = ">>,
     branch_target(Fail, Labels, Context, Index), <<"; } break; }">>].

get_map_elements(Source, Fail, Fields, Index, Labels, Context) ->
    {Declarations, Writes, Checks} = get_map_fields(Source, Fields, [], [], [], Context, Index),
    [<<"{ ">>, Declarations,
     <<"if (">>, lists:join(<<" && ">>, Checks), <<") { ">>, Writes,
     <<"pc = ">>, integer_to_list(Index + 1), <<"; } else { pc = ">>,
     branch_target(Fail, Labels, Context, Index), <<"; } break; }">>].

get_map_fields(_, [], Declarations, Writes, Checks, _, _) ->
    {lists:reverse(Declarations), lists:reverse(Writes), lists:reverse(Checks)};
get_map_fields(Source, [Key, Dest | Rest], Declarations, Writes, Checks, Context, Index) ->
    Name = [<<"const mapValue">>, integer_to_list(length(Declarations)), <<" = rt.mapGet(">>,
            operand(Source, Context, Index), <<", ">>, operand(Key, Context, Index), <<"); ">>],
    Write = write_register(Dest, [<<"mapValue">>, integer_to_list(length(Declarations))], Context, Index),
    Check = [<<"mapValue">>, integer_to_list(length(Declarations)), <<" !== null">>],
    get_map_fields(Source, Rest, [Name | Declarations], [Write | Writes], [Check | Checks], Context, Index).

selection(Kind, Source, Fail, Choices, Labels, Context, Index) ->
    Value = operand(Source, Context, Index),
    Read = case Kind of
        value -> Value;
        arity -> [<<"rt.tupleSize(">>, Value, <<")">>]
    end,
    Cases = selection_cases(Kind, Choices, undefined, #{}, Labels, Context, Index),
    [<<"{ const value = ">>, Read, <<"; ">>, Cases, <<"pc = ">>,
     branch_target(Fail, Labels, Context, Index), <<"; break; }">>].

selection_cases(_, [], _, _, _, _, _) -> [];
selection_cases(Kind, [Choice, {f, Label} | Rest], Expected, Seen, Labels, Context, Index) ->
    {ChoiceKind, Key} = selection_choice(Kind, Choice, Context, Index),
    case (Expected =:= undefined orelse Expected =:= ChoiceKind) andalso
         not maps:is_key(Key, Seen) of
        true -> ok;
        false -> unsupported(Context, Index, "mixed or duplicate selection choices")
    end,
    Condition = case Kind of
        value -> [<<"rt.equalExact(value, ">>, operand(Choice, Context, Index), <<")">>];
        arity -> [<<"value === ">>, integer_to_list(Key)]
    end,
    [<<"if (">>, Condition, <<") { pc = ">>, branch_target(Label, Labels, Context, Index),
     <<"; break; } ">>,
     selection_cases(Kind, Rest, ChoiceKind, Seen#{Key => true}, Labels, Context, Index)];
selection_cases(_, _, _, _, _, Context, Index) ->
    unsupported(Context, Index, "invalid selection choice list").

selection_choice(arity, Key, _, _) when is_integer(Key), Key >= 0, Key =< 9007199254740991 ->
    {arity, Key};
selection_choice(value, {atom, Key}, _, _) when is_atom(Key) -> {atom, Key};
selection_choice(value, {integer, Key}, _, _) when is_integer(Key) -> {integer, Key};
selection_choice(value, {float, Key}, _, _) when is_float(Key) -> {float, Key};
selection_choice(value, {literal, Key}, _, _) when is_atom(Key) -> {atom, Key};
selection_choice(value, {literal, Key}, _, _) when is_integer(Key) -> {integer, Key};
selection_choice(value, {literal, Key}, _, _) when is_float(Key) -> {float, Key};
selection_choice(_, _, Context, Index) -> unsupported(Context, Index, "invalid selection choice").

comparison(Op, Left, Right) ->
    {Prefix, Function, Suffix} = case Op of
        is_eq_exact -> {<<>>, <<"equalExact">>, <<>>};
        is_ne_exact -> {<<"!">>, <<"equalExact">>, <<>>};
        is_eq -> {<<>>, <<"equalNumeric">>, <<>>};
        is_ne -> {<<"!">>, <<"equalNumeric">>, <<>>};
        is_lt -> {<<>>, <<"compare">>, <<" < 0">>};
        is_ge -> {<<>>, <<"compare">>, <<" >= 0">>}
    end,
    [Prefix, <<"rt.">>, Function, <<"(">>, Left, <<", ">>, Right, <<")">>, Suffix].

branch(Condition, Target, Index, Labels, Context) ->
    [<<"pc = ">>, Condition, <<" ? ">>, integer_to_list(Index + 1), <<" : ">>,
     branch_target(Target, Labels, Context, Index), <<"; break;">>].

tail_call(Module, Name, Arity, External) ->
    [<<"return {type: 'tail', module: ">>, string(Module), <<", name: ">>, string(Name),
     <<", args: rt.args(x, ">>, integer_to_list(Arity), <<"), external: ">>,
     atom_to_list(External), <<"};">>].

call(Module, Name, Arity, External, Index) ->
    [<<"if (y === null) throw new Error('call without allocated stack frame'); ">>,
     <<"return {type: 'call', module: ">>, string(Module), <<", name: ">>, string(Name),
     <<", args: rt.args(x, ">>, integer_to_list(Arity), <<"), external: ">>,
     atom_to_list(External), <<", state: {pc: ">>, integer_to_list(Index + 1), <<", y}};">>].

%% Dynamic Module:Function(Args) calls keep their arguments in x0..x(N-1),
%% the module in xN and the function in x(N+1).
apply_args(Arity) ->
    N = integer_to_list(Arity),
    [<<"[rt.read(x, ">>, N, <<"), rt.read(x, ">>, integer_to_list(Arity + 1),
     <<"), rt.args(x, ">>, N, <<").reduceRight((tail, head) => rt.cons(head, tail), rt.nil())]">>].

deallocate(Size) -> [<<"y = rt.deallocate(y, ">>, integer_to_list(Size), <<"); ">>].

init_yregs(Registers, Context, Index) ->
    case [N || {y, N} <- Registers, is_integer(N), N >= 0, N < 1024] of
        Numbers when length(Numbers) =:= length(Registers) ->
            case Numbers =:= lists:usort(Numbers) of
                true ->
                    [<<"rt.initYregs(y, [">>,
                     lists:join(<<", ">>, [integer_to_list(N) || N <- Numbers]),
                     <<"]); ">>, next(Index)];
                false -> unsupported(Context, Index, "invalid y register initialization order")
            end;
        _ -> unsupported(Context, Index, "invalid y register initialization")
    end.

register_operand({x, _} = Register, Context, Index) -> operand(Register, Context, Index);
register_operand({y, _} = Register, Context, Index) -> operand(Register, Context, Index);
register_operand(Other, Context, Index) ->
    unsupported(Context, Index, io_lib:format("unsupported register ~tp", [Other])).

write_register({x, Register}, Value, _, _) when is_integer(Register), Register >= 0, Register < 1024 ->
    [<<"x[">>, integer_to_list(Register), <<"] = ">>, Value, <<"; ">>];
write_register({y, Register}, Value, _, _) when is_integer(Register), Register >= 0, Register < 1024 ->
    [<<"rt.writeY(y, ">>, integer_to_list(Register), <<", ">>, Value, <<"); ">>];
write_register(Other, _, Context, Index) ->
    unsupported(Context, Index, io_lib:format("unsupported register ~tp", [Other])).

operand({x, Register}, _, _) when is_integer(Register), Register >= 0, Register < 1024 ->
    [<<"rt.read(x, ">>, integer_to_list(Register), <<")">>];
operand({y, Register}, _, _) when is_integer(Register), Register >= 0, Register < 1024 ->
    [<<"rt.readY(y, ">>, integer_to_list(Register), <<")">>];
operand({tr, {x, Register}, _Type}, Context, Index)
  when is_integer(Register), Register >= 0, Register < 1024 ->
    operand({x, Register}, Context, Index);
operand({tr, {y, Register}, _Type}, Context, Index)
  when is_integer(Register), Register >= 0, Register < 1024 ->
    operand({y, Register}, Context, Index);
operand({integer, Integer}, _, _) when is_integer(Integer) -> [integer_to_list(Integer), <<"n">>];
%% beam_disasm decodes some integer literal sources (e.g. of select_val) as {i, N}.
operand({i, Integer}, _, _) when is_integer(Integer) -> [integer_to_list(Integer), <<"n">>];
operand({atom, Atom}, _, _) when is_atom(Atom) -> [<<"rt.atom(">>, string(Atom), <<")">>];
operand(nil, _, _) -> <<"rt.nil()">>;
operand({literal, Term}, Context, Index) ->
    case get(beam2js_literals) of
        {Count, Builders, Seen} ->
            N = case Seen of
                #{Term := Existing} -> Existing;
                _ ->
                    Steps = literal_steps([{term, Term}], [], Context, Index),
                    put(beam2js_literals, {Count + 1, [Steps | Builders], Seen#{Term => Count}}),
                    Count
            end,
            [<<"literal(rt, ">>, integer_to_list(N), <<")">>];
        undefined ->
            [<<"(()=>{const s=[];">>, literal_steps([{term, Term}], [], Context, Index),
             <<"return s.pop();})()">>]
    end;
operand({float, Float}, _, _) when is_float(Float) ->
    [<<"rt.float(">>, float_to_binary(Float, [short]), <<")">>];
operand(Other, Context, Index) ->
    unsupported(Context, Index, io_lib:format("unsupported operand ~tp", [Other])).

literal_steps([], Steps, _, _) -> lists:reverse(Steps);
literal_steps([{term, []} | Rest], Steps, Context, Index) ->
    literal_steps(Rest, [<<"s.push(rt.nil());">> | Steps], Context, Index);
literal_steps([{term, [Head | Tail]} | Rest], Steps, Context, Index) ->
    literal_steps([{term, Tail}, {term, Head}, cons | Rest], Steps, Context, Index);
literal_steps([{term, Fun} | Rest], Steps, Context, Index) when is_function(Fun) ->
    {module, Module} = erlang:fun_info(Fun, module),
    {name, Name} = erlang:fun_info(Fun, name),
    {arity, Arity} = erlang:fun_info(Fun, arity),
    {env, Environment} = erlang:fun_info(Fun, env),
    Step = case erlang:fun_info(Fun, type) of
        {type, external} ->
            [<<"s.push(rt.externalFun(">>, string(Module), <<", ">>, string(Name), <<", ">>,
             integer_to_list(Arity), <<"));">>];
        {type, local} ->
            [<<"s.push(rt.makeFun(">>, string(Module), <<", ">>, string(Name), <<", ">>,
             integer_to_list(Arity), <<", [">>,
             lists:join(<<", ">>, [literal_inline(E) || E <- Environment]), <<"]));">>]
    end,
    literal_steps(Rest, [Step | Steps], Context, Index);
literal_steps([{term, Map} | Rest], Steps, Context, Index) when is_map(Map) ->
    Entries = maps:to_list(Map),
    literal_steps([{map_elements, Entries}, {map, map_size(Map)} | Rest], Steps, Context, Index);
literal_steps([{term, Tuple} | Rest], Steps, Context, Index) when is_tuple(Tuple) ->
    literal_steps([{elements, tuple_to_list(Tuple)}, {tuple, tuple_size(Tuple)} | Rest],
                  Steps, Context, Index);
literal_steps([{term, Integer} | Rest], Steps, Context, Index) when is_integer(Integer) ->
    literal_steps(Rest, [[<<"s.push(">>, integer_to_list(Integer), <<"n);">>] | Steps], Context, Index);
literal_steps([{term, Float} | Rest], Steps, Context, Index) when is_float(Float) ->
    literal_steps(Rest, [[<<"s.push(rt.float(">>, float_to_binary(Float, [short]), <<"));">>] | Steps],
                  Context, Index);
literal_steps([{term, Atom} | Rest], Steps, Context, Index) when is_atom(Atom) ->
    literal_steps(Rest, [[<<"s.push(rt.atom(">>, string(Atom), <<"));">>] | Steps], Context, Index);
literal_steps([{term, Bits} | Rest], Steps, Context, Index) when is_bitstring(Bits) ->
    Size = bit_size(Bits),
    Padding = (8 - Size rem 8) rem 8,
    Bytes = binary_to_list(<<Bits/bitstring, 0:Padding>>),
    Step = [<<"s.push(rt.bitstring([">>,
            lists:join(<<",">>, [integer_to_list(Byte) || Byte <- Bytes]),
            <<"],">>, integer_to_list(Size), <<"));">>],
    literal_steps(Rest, [Step | Steps], Context, Index);
literal_steps([{term, Other} | _], _, Context, Index) ->
    unsupported(Context, Index, io_lib:format("unsupported literal value ~tp", [Other]));
literal_steps([{elements, []} | Rest], Steps, Context, Index) ->
    literal_steps(Rest, Steps, Context, Index);
literal_steps([{elements, [Head | Tail]} | Rest], Steps, Context, Index) ->
    literal_steps([{term, Head}, {elements, Tail} | Rest], Steps, Context, Index);
literal_steps([cons | Rest], Steps, Context, Index) ->
    literal_steps(Rest, [<<"s.push(rt.cons(s.pop(),s.pop()));">> | Steps], Context, Index);
literal_steps([{map_elements, []} | Rest], Steps, Context, Index) ->
    literal_steps(Rest, Steps, Context, Index);
literal_steps([{map_elements, [{Key, Value} | Tail]} | Rest], Steps, Context, Index) ->
    literal_steps([{term, Key}, {term, Value}, {map_elements, Tail} | Rest], Steps, Context, Index);
literal_steps([{map, Size} | Rest], Steps, Context, Index) ->
    Step = [<<"s.push(rt.map((()=>{const entries=[];for(let i=0;i<">>,
            integer_to_list(Size), <<";i++){const value=s.pop(),key=s.pop();entries.unshift([key,value]);}return entries;})()));">>],
    literal_steps(Rest, [Step | Steps], Context, Index);
literal_steps([{tuple, Arity} | Rest], Steps, Context, Index) ->
    literal_steps(Rest, [[<<"s.push(rt.tuple(s.splice(s.length-">>, integer_to_list(Arity),
                           <<",">>, integer_to_list(Arity), <<")));">>] | Steps], Context, Index).

literal_inline(Term) ->
    case Term of
        I when is_integer(I) -> [integer_to_list(I), <<"n">>];
        F when is_float(F) -> [<<"rt.float(">>, float_to_binary(F, [short]), <<")">>];
        A when is_atom(A) -> [<<"rt.atom(">>, string(A), <<")">>];
        [] -> <<"rt.nil()">>;
        L when is_list(L) -> unsupported_literal_inline(L);
        T when is_tuple(T) -> unsupported_literal_inline(T);
        _ -> <<"null">>
    end.
unsupported_literal_inline(Term) ->
    error({unsupported_fun_environment, Term}).

target(Label, Labels, Context, Index) ->
    case maps:find(Label, Labels) of
        {ok, Target} when Label =/= 0 -> integer_to_list(Target);
        _ -> unsupported(Context, Index, io_lib:format("invalid branch label ~tp", [Label]))
    end.

branch_target(Label, Labels, Context, Index) ->
    Target = target(Label, Labels, Context, Index),
    case maps:get(Label, Labels) =< Index of
        true ->
            %% Charge after the branch so a yield does not replay its side effects.
            put(beam2js_backwards, true),
            [<<"(backwards = true, ">>, Target, <<")">>];
        false -> Target
    end.

unsupported({Name, Arity}, Index, Reason) ->
    throw({unsupported, io_lib:format("~tp/~B instruction ~tp: ~ts", [Name, Arity, Index, Reason])}).

string(Atom) when is_atom(Atom) ->
    string(atom_to_list(Atom));
string(Binary) when is_binary(Binary) ->
    string(unicode:characters_to_list(Binary));
string(Chars) when is_list(Chars) ->
    [$", [escape(Codepoint) || Codepoint <- Chars], $"].

escape(C) when C >= 16#20, C =< 16#7e, C =/= $", C =/= $\\ -> C;
escape(C) when C =< 16#ffff -> io_lib:format("\\u~4.16.0B", [C]);
escape(C) ->
    Value = C - 16#10000,
    [io_lib:format("\\u~4.16.0B", [16#d800 + (Value bsr 10)]),
     io_lib:format("\\u~4.16.0B", [16#dc00 + (Value band 16#3ff)])].

error_message(Format, Args) -> {error, lists:flatten(io_lib:format(Format, Args))}.
