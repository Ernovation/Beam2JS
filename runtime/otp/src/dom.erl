%% @doc Browser DOM access for Beam2JS applications.
%%
%% Element handles are opaque values returned by this module; pass them back
%% to DOM functions without inspecting or constructing them. Text, selectors,
%% attribute names, and style names are UTF-8 binaries. Functions that read an
%% absent value return the atom `undefined` where documented. This module is
%% available in browser builds with the DOM NIF loaded.
-module(dom).
-on_load(init/0).
-export([element_by_id/1, query/1, query/2, query_all/1, create/1,
         append/2, append_text/2, remove/1, clear/1, parent/1, children/1,
         read_text/1, set_text/2, read_value/1, set_value/2,
         get_attribute/2, set_attribute/3, remove_attribute/2,
         has_attribute/2, add_class/2, remove_class/2, toggle_class/2,
         has_class/2, set_style/3, get_style/2, set_property/3,
         get_property/2, focus/1, blur/1, scroll_into_view/1,
         listen/3, unlisten/1]).

-type element() :: term().
-type utf8_binary() :: binary().
-type property_value() :: utf8_binary() | boolean() | integer() | float().
-type listen_option() :: {capture, boolean()} |
                          {prevent_default, boolean()} |
                          {stop_propagation, boolean()}.
-type event() :: map().

-export_type([element/0, property_value/0, listen_option/0, event/0]).

%% @doc Finds an element by its DOM id.
%% Raises an error if no element has the given id.
-spec element_by_id(utf8_binary()) -> element().
element_by_id(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Returns the first document element matching a CSS selector, or
%% `undefined` when there is no match.
-spec query(utf8_binary()) -> element() | undefined.
query(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Returns the first descendant of `Root` matching a CSS selector, or
%% `undefined` when there is no match.
-spec query(element(), utf8_binary()) -> element() | undefined.
query(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Returns all document elements matching a CSS selector, in document
%% order. An empty result is `[]`.
-spec query_all(utf8_binary()) -> [element()].
query_all(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Creates an element with the given tag name. Returns `unsupported` if
%% the host document does not provide `createElement`.
-spec create(utf8_binary()) -> element() | unsupported.
create(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Appends `Child` to `Parent`, moving it from its current parent if
%% necessary. Returns `unsupported` if the host object cannot append children.
-spec append(element(), element()) -> ok | unsupported.
append(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Appends a UTF-8 text string as a text node; it is not parsed as HTML.
-spec append_text(element(), utf8_binary()) -> ok.
append_text(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Removes an element from its parent. Returns `unsupported` if the host
%% object does not implement `remove/0`.
-spec remove(element()) -> ok | unsupported.
remove(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Removes all child nodes from an element.
-spec clear(element()) -> ok.
clear(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Returns the parent element, or `undefined` when there is no parent.
-spec parent(element()) -> element() | undefined.
parent(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Returns the element's child elements in document order.
-spec children(element()) -> [element()].
children(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Reads the element's text content as a UTF-8 binary. Missing text
%% content is returned as `<<>>`.
-spec read_text(element()) -> utf8_binary().
read_text(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Replaces the element's text content with a UTF-8 string.
-spec set_text(element(), utf8_binary()) -> ok.
set_text(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Reads an element's `value` property. Returns `undefined` when it has
%% no such property, and `<<>>` when the value is nullish.
-spec read_value(element()) -> utf8_binary() | undefined.
read_value(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Sets an element's `value` property to a UTF-8 string.
-spec set_value(element(), utf8_binary()) -> ok.
set_value(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Reads an attribute. Returns `undefined` if the attribute is absent or
%% the host object does not support attribute reads.
-spec get_attribute(element(), utf8_binary()) -> utf8_binary() | undefined.
get_attribute(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Sets an attribute to a UTF-8 string.
-spec set_attribute(element(), utf8_binary(), utf8_binary()) -> ok.
set_attribute(_, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Removes the named attribute.
-spec remove_attribute(element(), utf8_binary()) -> ok.
remove_attribute(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Tests whether the named attribute exists.
-spec has_attribute(element(), utf8_binary()) -> boolean().
has_attribute(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Adds a CSS class to the element. Returns `unsupported` when the host
%% object does not expose a class list.
-spec add_class(element(), utf8_binary()) -> ok | unsupported.
add_class(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Removes a CSS class from the element. Returns `unsupported` when the
%% host object does not expose a class list.
-spec remove_class(element(), utf8_binary()) -> ok | unsupported.
remove_class(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Toggles a CSS class and returns whether it is present after toggling.
-spec toggle_class(element(), utf8_binary()) -> boolean().
toggle_class(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Tests whether an element has a CSS class.
-spec has_class(element(), utf8_binary()) -> boolean().
has_class(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Sets a CSS style property to a UTF-8 string.
-spec set_style(element(), utf8_binary(), utf8_binary()) -> ok.
set_style(_, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Reads a CSS style property. Returns `undefined` when the host object
%% does not expose a style declaration; an unset property is `<<>>`.
-spec get_style(element(), utf8_binary()) -> utf8_binary() | undefined.
get_style(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Sets a readable DOM property. Values may be binaries, booleans,
%% integers, or floats; `undefined` clears a property. Other values raise
%% `badarg`.
-spec set_property(element(), utf8_binary(), property_value() | undefined) -> ok.
set_property(_, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Reads a DOM property. Strings are returned as binaries, booleans and
%% numbers as Erlang values, and object values as opaque handles. Null,
%% undefined, and unsupported value types are returned as `undefined`.
-spec get_property(element(), utf8_binary()) -> property_value() | element() | undefined.
get_property(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Moves focus to the element. Returns `unsupported` if the host object
%% has no focus method.
-spec focus(element()) -> ok | unsupported.
focus(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Removes focus from the element. Returns `unsupported` if the host
%% object has no blur method.
-spec blur(element()) -> ok | unsupported.
blur(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Smoothly scrolls the element into view, centered in its scroll area.
%% Returns `unsupported` if the host object has no scroll method.
-spec scroll_into_view(element()) -> ok | unsupported.
scroll_into_view(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Subscribes the calling process to an event. Options are `{capture,
%% Boolean}`, `{prevent_default, Boolean}`, and `{stop_propagation, Boolean}`;
%% each option may appear at most once. On success returns `{ok, Ref}`. Returns
%% `{error, unsupported_target}` when the target cannot receive events, or
%% `{error, scheduled_process_required}` when called outside a scheduled
%% process. Events are sent as `{dom_event, Ref, EventType, EventMap}`. The
%% subscription is removed when the process exits.
-spec listen(element(), atom(), [listen_option()]) ->
    {ok, reference()} | {error, unsupported_target | scheduled_process_required}.
listen(_, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Removes an event subscription created by the calling process. Raises
%% `badarg` for an unknown reference or one owned by another process.
-spec unlisten(reference()) -> ok.
unlisten(_) -> erlang:nif_error(nif_not_loaded).

init() -> erlang:load_nif("dom", 0).
