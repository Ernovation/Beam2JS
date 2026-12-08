# Browser events as Erlang messages

The browser example uses the bundled DOM adapter to deliver browser events to
a scheduled Erlang process. JavaScript owns the DOM listeners; Erlang owns
application state and handles messages with ordinary selective `receive`.
The adapter does not invoke Erlang inline from a browser callback.

## Current implementation

The bundled [`dom` module](../runtime/otp/src/dom.erl) loads its JavaScript
implementation from [`dom.nif.mjs`](../runtime/otp/src/dom.nif.mjs). The
[`browser demo`](../examples/browser/browser_demo.erl) subscribes to button
clicks, form submissions and mouse movement. Its JavaScript
[bootstrap](../examples/browser/main.mjs) starts the Erlang receiver with
`runtime.spawnProcess`, reports completion or failure, and sends `stop` when
the user stops the process or leaves the page.

The adapter provides capability-scoped DOM operations:

- lookup and construction: `element_by_id/1`, `query/1,2`, `query_all/1`,
  `create/1`, `append/2`, `append_text/2`, `remove/1`, `clear/1`, `parent/1`
  and `children/1`;
- content and forms: `read_text/1`, `set_text/2`, `read_value/1`,
  `set_value/2`, `get_property/2` and `set_property/3`;
- attributes and presentation: `get_attribute/2`, `set_attribute/3`,
  `remove_attribute/2`, `has_attribute/2`, class operations and style
  accessors;
- actions and events: `focus/1`, `blur/1`, `scroll_into_view/1`, `listen/3`
  and `unlisten/1`.

Element values are opaque handles issued by the adapter. Text, selectors,
attribute names and style names are UTF-8 binaries. Missing values use the
documented `undefined` atom; optional unsupported browser methods return
`unsupported`. DOM property values support binaries, booleans and numbers;
object-valued reads return handles.

## Subscriptions

`dom:listen(Element, EventType, Options)` must run in a live scheduled Erlang
process. It returns `{ok, Ref}`, `{error, unsupported_target}` when the element
cannot receive events, or `{error, scheduled_process_required}` when there is
no scheduled owner. Invalid event types, malformed or improper option lists,
duplicate options and unknown options raise `badarg`.

The supported options are unique `{capture, Boolean}`,
`{prevent_default, Boolean}` and `{stop_propagation, Boolean}` entries; all
default to `false`. A successful subscription returns a fresh reference owned
by the calling process. `dom:unlisten(Ref)` removes that process's
subscription and raises `badarg` for an unknown or foreign reference. The
adapter also removes listeners when their owner process exits.

Each event is sent to the owner as:

```erlang
{dom_event, Ref, EventType, EventMap}
```

`EventMap` snapshots enumerable event properties during browser dispatch.
Property names become atoms. Strings become UTF-8 binaries, booleans become
`true` or `false`, integral JavaScript numbers become Erlang integers, other
finite numbers become floats, and non-null objects become opaque handles.
Nullish values, functions, symbols, non-finite numbers and properties whose
getter throws are omitted. A nonempty string `event.target.id` is also
available as `target_id`.

The subscription callback applies `prevent_default` and `stop_propagation`
synchronously, then snapshots the event and enqueues the message. These
options affect browser dispatch; an Erlang handler runs too late to cancel the
original event. `stop_propagation` does not stop other listeners on the same
target, and browser user-activation rules still apply.

Delivery uses the process's ordinary FIFO mailbox. Events are not throttled,
coalesced or backpressured, so high-rate events can grow a mailbox faster than
the Erlang process consumes it. Ordering is the order in which the adapter
enqueues events for that subscription; selective receive may process a later
matching message first. Do not treat a received event as proof of a trusted
user gesture.

## Example

The browser demo's receiver keeps state in Erlang and uses the DOM adapter for
UI changes:

```erlang
case dom:listen(Button, click, []) of
    {ok, Ref} ->
        receive
            {dom_event, Ref, click, _Data} ->
                dom:append_text(Message, <<"Clicked!">>);
            stop ->
                dom:unlisten(Ref)
        end;
    {error, Reason} ->
        {error, Reason}
end.
```

Run it with `rebar3 demo browser`; see the [README](../README.md#browser-demo)
for the page and server instructions. A scheduled Erlang process can wait in
`receive`; synchronous `runtime.invoke` is not an event-loop substitute.

## Boundaries

The adapter exposes explicit DOM operations and handles, not arbitrary
JavaScript callbacks or raw host objects. Browser callbacks only snapshot and
enqueue; Erlang work runs later under the cooperative scheduler. Scheduler
slots share one JavaScript event loop, and synchronous DOM/runtime operations
can still block it. Event subscription cleanup does not cancel the Erlang
process or remove messages already queued in its mailbox.
