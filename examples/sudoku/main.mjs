import {Runtime} from '../../runtime/beam2js.mjs';
import '../source-viewer.mjs';

const runtime = new Runtime({moduleBaseURL: new URL('/modules/', document.baseURI)});
const boardElement = document.getElementById('board');
const status = document.getElementById('status');
const inputs = [];
let sampleGrid;

const toList = values => values.reduceRight((tail, value) => runtime.cons(value, tail), runtime.nil());
const toGridTerm = grid => toList(grid.map(row => toList(row.map(value => BigInt(value)))));

for (let row = 0; row < 9; row++) {
  for (let col = 0; col < 9; col++) {
    const input = document.createElement('input');
    input.className = 'cell';
    input.type = 'text';
    input.inputMode = 'numeric';
    input.maxLength = 1;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', `Row ${row + 1}, column ${col + 1}`);
    input.dataset.row = String(row);
    input.dataset.col = String(col);
    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^1-9]/g, '').slice(-1);
      input.classList.remove('invalid', 'solved');
      input.classList.toggle('given', input.value !== '');
    });
    input.addEventListener('keydown', event => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const nextRow = row + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0);
      const nextCol = col + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0);
      if (nextRow >= 0 && nextRow < 9 && nextCol >= 0 && nextCol < 9) inputs[nextRow * 9 + nextCol].focus();
    });
    inputs.push(input);
    boardElement.append(input);
  }
}

function showStatus(message, kind = 'info') {
  status.textContent = message;
  status.dataset.kind = kind;
}

function readGrid() {
  return Array.from({length: 9}, (_, row) =>
    Array.from({length: 9}, (_, col) => Number(inputs[row * 9 + col].value || 0)));
}

function showGrid(grid, clues = null) {
  for (let index = 0; index < inputs.length; index++) {
    const row = Math.floor(index / 9);
    const col = index % 9;
    const input = inputs[index];
    input.value = grid[row][col] === 0 ? '' : String(grid[row][col]);
    input.classList.remove('invalid', 'solved');
    const isClue = clues ? clues[row][col] !== 0 : grid[row][col] !== 0;
    input.classList.toggle('given', isClue);
    if (!isClue && grid[row][col] !== 0) input.classList.add('solved');
  }
}

function fromErlangGrid(term) {
  const rows = [];
  for (let rowList = term; rowList !== runtime.nil(); rowList = runtime.listTail(rowList)) {
    const row = [];
    for (let cells = runtime.listHead(rowList); cells !== runtime.nil(); cells = runtime.listTail(cells)) {
      row.push(Number(runtime.listHead(cells)));
    }
    rows.push(row);
  }
  return rows;
}

function markConflicts(grid) {
  const mark = index => inputs[index].classList.add('invalid');
  const scan = indexes => {
    const seen = new Map();
    for (const index of indexes) {
      const value = grid[Math.floor(index / 9)][index % 9];
      if (value === 0) continue;
      if (seen.has(value)) {
        mark(index);
        for (const previous of seen.get(value)) mark(previous);
        seen.get(value).push(index);
      } else seen.set(value, [index]);
    }
  };
  for (let row = 0; row < 9; row++) scan(Array.from({length: 9}, (_, col) => row * 9 + col));
  for (let col = 0; col < 9; col++) scan(Array.from({length: 9}, (_, row) => row * 9 + col));
  for (let boxRow = 0; boxRow < 3; boxRow++) for (let boxCol = 0; boxCol < 3; boxCol++) {
    scan(Array.from({length: 9}, (_, offset) => (boxRow * 3 + Math.floor(offset / 3)) * 9 + boxCol * 3 + offset % 3));
  }
}

document.getElementById('solve').addEventListener('click', async () => {
  const grid = readGrid();
  inputs.forEach(input => input.classList.remove('invalid', 'solved'));
  showStatus('Solving in Erlang...');
  try {
    const result = await runtime.invokeAsync('sudoku', 'solve', [toGridTerm(grid)]);
    if (result === runtime.atom('invalid')) {
      markConflicts(grid);
      showStatus('These clues conflict. Duplicate values are marked in red.', 'error');
      return;
    }
    if (result === runtime.atom('unsolvable')) {
      showStatus('These clues are consistent, but they have no solution.', 'error');
      return;
    }
    if (!runtime.isType('is_tuple', result) || runtime.tupleElement(result, 1) !== runtime.atom('ok')) {
      throw new Error('Unexpected response from sudoku:solve/1');
    }
    showGrid(fromErlangGrid(runtime.tupleElement(result, 2)), grid);
    showStatus('Solved by sudoku:solve/1 in Erlang. Green digits were filled by the solver.');
  } catch (error) {
    showStatus(`The Erlang solver could not run: ${error.message}`, 'error');
    console.error('Sudoku solver failed:', error);
  }
});

document.getElementById('sample').addEventListener('click', () => {
  showGrid(sampleGrid);
  showStatus('Sample puzzle loaded.');
});

document.getElementById('clear').addEventListener('click', () => {
  showGrid(Array.from({length: 9}, () => Array(9).fill(0)));
  showStatus('Grid cleared. Enter clues, then solve.');
  inputs[0].focus();
});

try {
  sampleGrid = fromErlangGrid(await runtime.invokeAsync('sudoku', 'sample', []));
  showGrid(sampleGrid);
  showStatus('Sample puzzle ready. Edit the grid or solve it now.');
} catch (error) {
  showStatus(`Could not load the Erlang solver: ${error.message}`, 'error');
  console.error('Sudoku module failed to load:', error);
}
