# Crypto NIF example

Run the example from the repository root:

```sh
rebar3 demo crypto
```

The browser page is an interactive workbench. Its Erlang process listens for
the Run button, reads the form values through the DOM NIF, performs SHA-256,
SHA-512, HMAC-SHA-256, AES-CBC or AES-CTR through the bundled `crypto` module,
and writes the result back through the DOM NIF. Provide hex keys and IVs for
keyed operations; AES decryption accepts ciphertext as hex. The page's Erlang
process is `crypto_demo:listen/0` in the source shown on the page.
