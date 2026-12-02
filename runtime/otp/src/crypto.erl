%% @doc Cryptographic primitives provided by the Beam2JS Web Crypto adapter.
%%
%% This module supports SHA-1, SHA-224, SHA-256, SHA-384, and SHA-512 digests,
%% HMAC with those digest algorithms, secure random bytes, and AES-CBC, AES-CTR,
%% and AES-GCM one-shot encryption. Binary inputs must be byte-aligned. The
%% browser host must provide Web Crypto (normally a secure context).
-module(crypto).
-on_load(init/0).
-export([hash/2, hash/3, hash_init/1, hash_update/2, hash_final/1,
         mac/4, strong_rand_bytes/1, crypto_one_time/5]).

-type hash_algorithm() :: sha | sha1 | sha224 | sha256 | sha384 | sha512.
-type aes_algorithm() :: aes_128_cbc | aes_192_cbc | aes_256_cbc |
                          aes_128_ctr | aes_192_ctr | aes_256_ctr |
                          aes_128_gcm | aes_192_gcm | aes_256_gcm.
-type hash_context() :: term().

-export_type([hash_algorithm/0, aes_algorithm/0, hash_context/0]).

%% @doc Computes a complete digest of `Data' using the selected hash algorithm.
%% Returns the digest as a binary. Supported algorithms are `sha' (SHA-1),
%% `sha1', `sha224', `sha256', `sha384', and `sha512'.
-spec hash(hash_algorithm(), binary()) -> binary().
hash(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Computes a digest and returns its first `Length' bits as a bitstring.
%% `Length' must be a non-negative integer no larger than the full digest size
%% in bits; it need not be byte-aligned.
-spec hash(hash_algorithm(), binary(), non_neg_integer()) -> bitstring().
hash(_, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Starts an incremental digest operation and returns an opaque context.
-spec hash_init(hash_algorithm()) -> hash_context().
hash_init(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Adds bytes to an incremental digest and returns the same context for
%% chaining. The context must not have been finalized.
-spec hash_update(hash_context(), binary()) -> hash_context().
hash_update(_, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Finalizes an incremental digest and returns its binary result. A
%% context can be finalized only once.
-spec hash_final(hash_context()) -> binary().
hash_final(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Computes a message authentication code. `Type' must be `hmac'; the
%% supported hash algorithms are the same as for `hash/2'. Returns the MAC as
%% a binary.
-spec mac(hmac, hash_algorithm(), binary(), binary()) -> binary().
mac(_, _, _, _) -> erlang:nif_error(nif_not_loaded).

%% @doc Returns `Length' cryptographically secure random bytes. Length must be
%% a non-negative integer no greater than 2^31-1.
-spec strong_rand_bytes(non_neg_integer()) -> binary().
strong_rand_bytes(_) -> erlang:nif_error(nif_not_loaded).

%% @doc Encrypts or decrypts `Data' once using the specified AES algorithm.
%% Key sizes must match the algorithm (16, 24, or 32 bytes). `IV' is passed to
%% Web Crypto as the mode's initialization vector or counter. For AES-CTR it
%% must be a 16-byte counter block; AES-CBC requires a 16-byte IV. AES-GCM
%% uses the default Web Crypto tag settings and returns/accepts ciphertext
%% with the authentication tag appended. `Encrypt' selects encryption when
%% `true' and decryption when `false'. Returns the resulting binary. Invalid
%% algorithms, key sizes, IVs, or mode-specific data raise `badarg`.
-spec crypto_one_time(aes_algorithm(), binary(), binary(), binary(), boolean()) -> binary().
crypto_one_time(_, _, _, _, _) -> erlang:nif_error(nif_not_loaded).

init() -> erlang:load_nif("crypto", 0).
