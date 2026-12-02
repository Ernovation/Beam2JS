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

init() -> erlang:load_nif("dom", 0).

element_by_id(_) -> erlang:nif_error(nif_not_loaded).
query(_) -> erlang:nif_error(nif_not_loaded).
query(_, _) -> erlang:nif_error(nif_not_loaded).
query_all(_) -> erlang:nif_error(nif_not_loaded).
create(_) -> erlang:nif_error(nif_not_loaded).
append(_, _) -> erlang:nif_error(nif_not_loaded).
append_text(_, _) -> erlang:nif_error(nif_not_loaded).
remove(_) -> erlang:nif_error(nif_not_loaded).
clear(_) -> erlang:nif_error(nif_not_loaded).
parent(_) -> erlang:nif_error(nif_not_loaded).
children(_) -> erlang:nif_error(nif_not_loaded).
read_text(_) -> erlang:nif_error(nif_not_loaded).
set_text(_, _) -> erlang:nif_error(nif_not_loaded).
read_value(_) -> erlang:nif_error(nif_not_loaded).
set_value(_, _) -> erlang:nif_error(nif_not_loaded).
get_attribute(_, _) -> erlang:nif_error(nif_not_loaded).
set_attribute(_, _, _) -> erlang:nif_error(nif_not_loaded).
remove_attribute(_, _) -> erlang:nif_error(nif_not_loaded).
has_attribute(_, _) -> erlang:nif_error(nif_not_loaded).
add_class(_, _) -> erlang:nif_error(nif_not_loaded).
remove_class(_, _) -> erlang:nif_error(nif_not_loaded).
toggle_class(_, _) -> erlang:nif_error(nif_not_loaded).
has_class(_, _) -> erlang:nif_error(nif_not_loaded).
set_style(_, _, _) -> erlang:nif_error(nif_not_loaded).
get_style(_, _) -> erlang:nif_error(nif_not_loaded).
set_property(_, _, _) -> erlang:nif_error(nif_not_loaded).
get_property(_, _) -> erlang:nif_error(nif_not_loaded).
focus(_) -> erlang:nif_error(nif_not_loaded).
blur(_) -> erlang:nif_error(nif_not_loaded).
scroll_into_view(_) -> erlang:nif_error(nif_not_loaded).
listen(_, _, _) -> erlang:nif_error(nif_not_loaded).
unlisten(_) -> erlang:nif_error(nif_not_loaded).
