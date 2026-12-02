-module(browser_demo).
-export([run/0, listen/0]).

run() ->
    Message = dom:element_by_id(<<"message">>),
    dom:append_text(Message, <<"Hello from Erlang!">>).

listen() ->
    run(),
    Button = dom:element_by_id(<<"button">>),
    Form = dom:element_by_id(<<"task-form">>),
    Input = dom:element_by_id(<<"task-input">>),
    Activity = dom:element_by_id(<<"task-list">>),
    Message = dom:element_by_id(<<"message">>),
    MouseArea = dom:element_by_id(<<"mouse-area">>),
    decorate(Button, Form, Input, Activity),
    case dom:listen(Button, click, []) of
        {ok, ClickRef} ->
            case dom:listen(Form, submit, [{prevent_default, true}]) of
                {ok, SubmitRef} ->
                    case dom:listen(MouseArea, mousemove, []) of
                        {ok, MouseRef} ->
                            loop(Message, MouseArea, Form, Input, Activity,
                                 ClickRef, SubmitRef, MouseRef, 1, 0);
                        {error, Reason} ->
                            dom:unlisten(ClickRef),
                            dom:unlisten(SubmitRef),
                            {error, Reason}
                    end;
                {error, Reason} ->
                    dom:unlisten(ClickRef),
                    {error, Reason}
            end;
        {error, Reason} ->
            {error, Reason}
    end.

decorate(Button, Form, Input, Activity) ->
    dom:add_class(Button, <<"primary-action">>),
    dom:set_attribute(Button, <<"aria-label">>, <<"Record a click in Erlang">>),
    dom:set_attribute(Form, <<"data-runtime">>, <<"beam2js">>),
    dom:set_property(Input, <<"placeholder">>, <<"Write a task for Erlang...">>),
    dom:set_style(Activity, <<"--empty-state">>, <<"No tasks yet - add one above.">>).

loop(Message, MouseArea, Form, Input, Activity, ClickRef, SubmitRef, MouseRef,
     ClickCount, TaskCount) ->
    receive
        {dom_event, ClickRef, click, _Data} ->
            dom:append_text(Message, <<" Click ">>),
            dom:append_text(Message, integer_to_binary(ClickCount)),
            dom:append_text(Message, <<"!">>),
            loop(Message, MouseArea, Form, Input, Activity, ClickRef, SubmitRef,
                 MouseRef, ClickCount + 1, TaskCount);
        {dom_event, SubmitRef, submit, _Data} ->
            case dom:read_value(Input) of
                Value when Value =:= <<>> ->
                    dom:set_text(Form, <<"Add a task before submitting">>),
                    loop(Message, MouseArea, Form, Input, Activity, ClickRef,
                         SubmitRef, MouseRef, ClickCount, TaskCount);
                Value ->
                    add_task(Activity, Value, TaskCount + 1),
                    dom:set_value(Input, <<>>),
                    dom:set_attribute(Form, <<"aria-label">>, <<"Task added">>),
                    loop(Message, MouseArea, Form, Input, Activity, ClickRef,
                         SubmitRef, MouseRef, ClickCount, TaskCount + 1)
            end;
        {dom_event, MouseRef, mousemove, #{clientX := X, clientY := Y}} ->
            dom:set_text(MouseArea, <<"Mouse: ">>),
            dom:append_text(MouseArea, integer_to_binary(trunc(X))),
            dom:append_text(MouseArea, <<", ">>),
            dom:append_text(MouseArea, integer_to_binary(trunc(Y))),
            loop(Message, MouseArea, Form, Input, Activity, ClickRef, SubmitRef,
                 MouseRef, ClickCount, TaskCount);
        stop ->
            dom:unlisten(ClickRef),
            dom:unlisten(SubmitRef),
            dom:unlisten(MouseRef)
    end.

add_task(Activity, Value, Number) ->
    Item = dom:create(<<"li">>),
    dom:add_class(Item, <<"task-item">>),
    dom:set_attribute(Item, <<"data-task-number">>, integer_to_binary(Number)),
    dom:set_text(Item, Value),
    dom:append(Activity, Item).
