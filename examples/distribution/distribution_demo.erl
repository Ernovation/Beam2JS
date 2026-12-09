-module(distribution_demo).
-export([start/0]).

start() ->
    Status = dom:element_by_id(<<"status">>),
    AuthForm = dom:element_by_id(<<"auth-form">>),
    Username = dom:element_by_id(<<"username">>),
    Password = dom:element_by_id(<<"password">>),
    Authenticate = dom:element_by_id(<<"authenticate">>),
    case dom:listen(AuthForm, submit, [{prevent_default, true}]) of
        {ok, AuthRef} ->
            dom:set_text(Status, <<"Enter your server credentials to connect.">>),
            authenticate_loop(AuthRef, Status, AuthForm, Username, Password, Authenticate, 0);
        {error, _Reason} ->
            dom:set_text(Status, <<"Unable to start authentication form.">>)
    end.

authenticate_loop(AuthRef, Status, AuthForm, Username, Password, Authenticate, RequestId) ->
    receive
        {dom_event, AuthRef, submit, _Event} ->
            dom:set_property(Authenticate, <<"disabled">>, true),
            dom:set_text(Status, <<"Authenticating...">>),
            ok = beam2js_dist:send({authenticate, RequestId,
                                    dom:read_value(Username), dom:read_value(Password)}),
            receive
                {auth_reply, RequestId, {ok, _User}} ->
                    dom:unlisten(AuthRef),
                    dom:set_value(Password, <<>>),
                    dom:set_property(AuthForm, <<"hidden">>, true),
                    start_session(Status);
                {auth_reply, RequestId, {error, authentication_failed}} ->
                    dom:set_value(Password, <<>>),
                    dom:set_property(Authenticate, <<"disabled">>, false),
                    dom:set_text(Status, <<"Authentication failed. Try again.">>),
                    authenticate_loop(AuthRef, Status, AuthForm, Username, Password,
                                      Authenticate, RequestId + 1);
                {auth_reply, RequestId, _Other} ->
                    dom:set_value(Password, <<>>),
                    dom:set_property(Authenticate, <<"disabled">>, false),
                    dom:set_text(Status, <<"Authentication failed. Try again.">>),
                    authenticate_loop(AuthRef, Status, AuthForm, Username, Password,
                                      Authenticate, RequestId + 1)
            after 30000 ->
                dom:set_value(Password, <<>>),
                dom:set_property(Authenticate, <<"disabled">>, false),
                dom:set_text(Status, <<"Authentication timed out. Try again.">>),
                authenticate_loop(AuthRef, Status, AuthForm, Username, Password,
                                  Authenticate, RequestId + 1)
            end
    end.

start_session(Status) ->
    LocalPid = dom:element_by_id(<<"local-pid">>),
    PeerForm = dom:element_by_id(<<"peer-form">>),
    PeerInput = dom:element_by_id(<<"peer-pid">>),
    ConnectPeer = dom:element_by_id(<<"connect-peer">>),
    PeersElement = dom:element_by_id(<<"peers">>),
    MessageInput = dom:element_by_id(<<"message">>),
    Messages = dom:element_by_id(<<"messages">>),
    process_flag(trap_exit, true),
    ok = beam2js_dist:await_registration(self()),
    case dom:listen(PeerForm, submit, [{prevent_default, true}]) of
        {ok, PeerRef} ->
            dom:set_property(ConnectPeer, <<"disabled">>, false),
            dom:set_text(Status, <<"Ready. Paste a peer token to connect.">>),
            dom:set_value(LocalPid, beam2js_dist:pid_to_token(self())),
            session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                         Messages, #{}, #{}, 1);
        {error, _Reason} ->
            dom:set_text(Status, <<"Unable to start peer controls.">>)
    end.

session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput, Messages,
             Peers, SendRefs, NextPeerId) ->
    receive
        {dom_event, PeerRef, submit, _Event} ->
            case decode_peer(dom:read_value(PeerInput)) of
                {ok, Pid} ->
                    dom:set_value(PeerInput, <<>>),
                    {NewPeers, NewSendRefs, NewNextPeerId} =
                        connect_peer(Pid, Status, PeersElement, Peers, SendRefs, NextPeerId),
                    session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                                 Messages, NewPeers, NewSendRefs, NewNextPeerId);
                error ->
                    dom:set_text(Status, <<"Peer connection failed: invalid PID token.">>),
                    session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                                 Messages, Peers, SendRefs, NextPeerId)
            end;
        {dom_event, SendRef, click, _Event} ->
            case maps:find(SendRef, SendRefs) of
                {ok, Pid} ->
                    send_message(Pid, MessageInput, Messages),
                    session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                                 Messages, Peers, SendRefs, NextPeerId);
                error ->
                    session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                                 Messages, Peers, SendRefs, NextPeerId)
            end;
        {'DOWN', MonitorRef, process, Pid, Reason} ->
            NewPeers = update_peer(Pid, monitor, MonitorRef, Reason, Peers),
            session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                         Messages, NewPeers, SendRefs, NextPeerId);
        {'EXIT', Pid, Reason} ->
            NewPeers = update_peer(Pid, link, undefined, Reason, Peers),
            session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                         Messages, NewPeers, SendRefs, NextPeerId);
        {chat, _Sender, Text} when is_binary(Text) ->
            dom:append_text(Messages, <<"Received: ">>),
            dom:append_text(Messages, Text),
            dom:append_text(Messages, <<"\n">>),
            session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                         Messages, Peers, SendRefs, NextPeerId);
        _Other ->
            session_loop(Status, PeerRef, PeerInput, PeersElement, MessageInput,
                         Messages, Peers, SendRefs, NextPeerId)
    end.

decode_peer(Token) ->
    try beam2js_dist:token_to_pid(trim_token(Token)) of
        Pid when is_pid(Pid) -> {ok, Pid};
        _ -> error
    catch
        error:badarg -> error
    end.

trim_token(Token) ->
    list_to_binary(trim_right(trim_left(binary_to_list(Token)))).

trim_left([C | Rest]) when C =:= 32; C =:= 9; C =:= 10; C =:= 13 ->
    trim_left(Rest);
trim_left(List) ->
    List.

trim_right(List) ->
    lists:reverse(trim_left(lists:reverse(List))).

connect_peer(Pid, Status, PeersElement, Peers, SendRefs, NextPeerId) ->
    case maps:find(Pid, Peers) of
        {ok, _Peer} ->
            dom:set_text(Status, <<"That peer is already connected.">>),
            {Peers, SendRefs, NextPeerId};
        error ->
            Row = dom:create(<<"li">>),
            Label = dom:create(<<"code">>),
            PeerStatus = dom:create(<<"span">>),
            SendButton = dom:create(<<"button">>),
            dom:set_text(Label, <<"Peer ", (integer_to_binary(NextPeerId))/binary, " ">>),
            dom:set_text(PeerStatus, <<"linked and monitored ">>),
            dom:set_attribute(PeerStatus, <<"data-peer-state">>, <<"true">>),
            dom:set_attribute(SendButton, <<"type">>, <<"button">>),
            dom:set_text(SendButton, <<"Send">>),
            dom:append(Row, Label),
            dom:append(Row, PeerStatus),
            dom:append(Row, SendButton),
            dom:append(PeersElement, Row),
            {ok, SendRef} = dom:listen(SendButton, click, []),
            MonitorRef = monitor(process, Pid),
            link(Pid),
            Peer = #{status => PeerStatus, button => SendButton,
                     monitor_ref => MonitorRef, monitor_reason => undefined,
                     link_reason => undefined},
            dom:set_text(Status, <<"Connected to peer. Add another peer or send a message.">>),
            {Peers#{Pid => Peer}, SendRefs#{SendRef => Pid}, NextPeerId + 1}
    end.

send_message(Pid, MessageInput, Messages) ->
    Text = dom:read_value(MessageInput),
    Pid ! {chat, self(), Text},
    dom:append_text(Messages, <<"Sent: ">>),
    dom:append_text(Messages, Text),
    dom:append_text(Messages, <<"\n">>).

update_peer(Pid, Kind, MonitorRef, Reason, Peers) ->
    case maps:find(Pid, Peers) of
        {ok, Peer} ->
            case Kind of
                monitor ->
                    case maps:get(monitor_ref, Peer) =:= MonitorRef of
                        true -> update_peer_status(Peer#{monitor_reason := Reason}, Peers, Pid);
                        false -> Peers
                    end;
                link ->
                    update_peer_status(Peer#{link_reason := Reason}, Peers, Pid);
                _ -> Peers
            end;
        error -> Peers
    end.

update_peer_status(Peer, Peers, Pid) ->
    Reasons = [Reason || Reason <- [
        reason_text(<<"monitor">>, maps:get(monitor_reason, Peer)),
        reason_text(<<"link">>, maps:get(link_reason, Peer))
    ], Reason =/= undefined],
    Text = case Reasons of
        [] -> <<"linked and monitored">>;
        _ -> iolist_to_binary(lists:join(<<", ">>, Reasons))
    end,
    dom:set_text(maps:get(status, Peer), <<" ", Text/binary, " ">>),
    case Reasons of
        [] -> ok;
        _ -> dom:set_property(maps:get(button, Peer), <<"disabled">>, true)
    end,
    Peers#{Pid => Peer}.

reason_text(_Kind, undefined) ->
    undefined;
reason_text(Kind, Reason) when is_atom(Reason) ->
    <<Kind/binary, ": ", (atom_to_binary(Reason, utf8))/binary>>;
reason_text(Kind, Reason) ->
    Text = iolist_to_binary(io_lib:format("~tp", [Reason])),
    <<Kind/binary, ": ", Text/binary>>.
