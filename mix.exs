defmodule Beam2JS.MixProject do
  use Mix.Project

  def project do
    [
      app: :beam2js,
      version: "0.1.0",
      elixir: ">= 1.14.0",
      description: "Compile a supported subset of Erlang BEAM modules to JavaScript",
      start_permanent: Mix.env() == :prod,
      deps: deps(),
      package: package()
    ]
  end

  defp deps do
    [{:cowboy, "2.21.0"}]
  end

  defp package do
    [
      licenses: ["Apache-2.0"],
      links: %{"GitHub" => "https://github.com/Ernovation/Beam2JS"},
      files: [
        "src",
        "runtime",
        "examples",
        "README.md",
        "LICENSE",
        "mix.exs",
        "rebar.config",
        "docs/dependency.md",
        "docs/distribution-authentication.md",
        "docs/compatibility.md",
        "docs/bifs-otp-29.1.3.md",
        "docs/browser-events.md",
        "docs/design.md",
        "docs/opcodes-otp-29.1.3.md",
        "docs/otp-opcode-tests.md",
        "docs/terms.md"
      ]
    ]
  end
end
