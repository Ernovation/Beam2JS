// Share one definition list between direct native dispatch and load_nif.
export function defineNativeModule(module, build) {
  let definitions;
  const bifs = () => {
    if (definitions) return definitions;
    const found = [];
    build((name, arity, run) => found.push([name, arity, run]));
    definitions = found;
    return definitions;
  };
  return {
    module,
    bifs,
    nif: () => bifs().map(([name, arity, run]) => ({
      name,
      arity,
      exported: true,
      run: (rt, args, state, budget, pid) => {
        const values = Array.from({length: arity}, (_, index) => rt.read(args, index));
        const result = run(rt, values, pid);
        return result !== null && typeof result === 'object' && !Array.isArray(result) &&
          typeof result.type === 'string'
          ? result
          : {type: 'return', value: result};
      },
    })),
  };
}
