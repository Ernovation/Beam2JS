-module(crypto).
-on_load(init/0).
-export([hash/2, hash/3, hash_init/1, hash_update/2, hash_final/1,
         mac/4, strong_rand_bytes/1, crypto_one_time/5]).

init() -> erlang:load_nif("crypto", 0).

hash(_, _) -> erlang:nif_error(nif_not_loaded).
hash(_, _, _) -> erlang:nif_error(nif_not_loaded).
hash_init(_) -> erlang:nif_error(nif_not_loaded).
hash_update(_, _) -> erlang:nif_error(nif_not_loaded).
hash_final(_) -> erlang:nif_error(nif_not_loaded).
mac(_, _, _, _) -> erlang:nif_error(nif_not_loaded).
strong_rand_bytes(_) -> erlang:nif_error(nif_not_loaded).
crypto_one_time(_, _, _, _, _) -> erlang:nif_error(nif_not_loaded).
