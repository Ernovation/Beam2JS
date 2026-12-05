-module(dom_http_probe).
-export([sync/1, request/1, request3/1, post/1, async/1, cancel/1, timeout/1]).

sync(URL) ->
    http:request(get, {URL, [{"x-client", "beam2js"}]}, [],
                [{body_format, binary}]).

request(URL) ->
    http:request(URL).

request3(URL) ->
    http:request(get, URL, []).

post(URL) ->
    http:request(post, {URL, [{"x-client", "beam2js"}],
                       "application/json", [123, [34, 111, 107, 34, 58,
                                                  116, 114, 117, 101, 125]]},
                [], [{body_format, binary}]).

async(URL) ->
    {ok, RequestId} = http:request(get, {URL, []}, [], [{sync, false}]),
    receive
        {http, {RequestId, Result}} -> Result
    after 5000 ->
        timeout
    end.

cancel(URL) ->
    {ok, RequestId} = http:request(get, {URL, []}, [], [{sync, false}]),
    {http:cancel_request(RequestId), RequestId}.

timeout(URL) ->
    http:request(get, {URL, []}, [{timeout, 1}], [{body_format, binary}]).
