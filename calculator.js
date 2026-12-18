(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const expressionView = $("#expression");
  const resultView = $("#result");
  const previousView = $("#previousLine");
  const messageView = $("#displayMessage");
  let expression = "";
  let answer = 0;
  let memory = 0;
  let angleMode = "DEG";
  let shifted = false;
  let alpha = false;
  let soundMuted = false;
  let audioContext = null;
  let justEvaluated = false;
  let history = [];

  const functionNames = new Set([
    "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh",
    "log", "ln", "sqrt", "cbrt", "abs", "exp", "nCr", "nPr"
  ]);
  const toRadians = (value) => angleMode === "DEG" ? value * Math.PI / 180 : angleMode === "GRAD" ? value * Math.PI / 200 : value;
  const fromRadians = (value) => angleMode === "DEG" ? value * 180 / Math.PI : angleMode === "GRAD" ? value * 200 / Math.PI : value;

  function format(value) {
    if (!Number.isFinite(value)) throw new Error(value === Infinity || value === -Infinity ? "Result is outside the finite range" : "Invalid operation");
    if (Object.is(value, -0) || Math.abs(value) < 1e-14) value = 0;
    if (Math.abs(value) >= 1e12 || (Math.abs(value) > 0 && Math.abs(value) < 1e-7)) {
      return value.toExponential(8).replace(/\.?0+e/, "e").replace("e+", "e");
    }
    return Number(value.toPrecision(12)).toString();
  }

  function tokenize(source) {
    const tokens = [];
    const pattern = /\s*([0-9]+(?:\.[0-9]*)?(?:[eE][+\-]?[0-9]+)?|\.[0-9]+|[A-Za-z]+|π|[()+\-−×*/÷^!%°,])/y;
    let position = 0;
    while (position < source.length) {
      pattern.lastIndex = position;
      const match = pattern.exec(source);
      if (!match) throw new Error(`Unexpected character: ${source[position]}`);
      let value = match[1];
      position = pattern.lastIndex;
      if (value === "−") value = "-";
      if (value === "×") value = "*";
      if (value === "÷") value = "/";
      if (value === "π") value = "pi";
      tokens.push(value);
    }
    const withMultiplication = [];
    for (let i = 0; i < tokens.length; i++) {
      const current = tokens[i];
      const prior = withMultiplication[withMultiplication.length - 1];
      const priorEndsValue = prior !== undefined && (/^(?:\d|\.)/.test(prior) || ["pi", "e", "Ans", ")", "!", "%"].includes(prior));
      const currentStartsValue = /^(?:\d|\.)/.test(current) || ["pi", "e", "Ans", "("].includes(current) || functionNames.has(current);
      if (priorEndsValue && currentStartsValue) withMultiplication.push("*");
      withMultiplication.push(current);
    }
    return withMultiplication;
  }

  function factorial(value) {
    if (!Number.isInteger(value) || value < 0 || value > 170) throw new Error("Factorial requires an integer from 0 to 170");
    let result = 1;
    for (let i = 2; i <= value; i++) result *= i;
    return result;
  }

  function combination(n, r, permutation) {
    if (!Number.isInteger(n) || !Number.isInteger(r) || n < 0 || r < 0 || r > n || n > 170) throw new Error("n and r must be integers with 0 ≤ r ≤ n ≤ 170");
    let result = 1;
    const count = permutation ? r : Math.min(r, n - r);
    for (let i = 0; i < count; i++) result *= (n - i) / (i + 1);
    return permutation ? Math.round(result * factorial(r)) : Math.round(result);
  }

  function callFunction(name, values) {
    if (name === "nCr" || name === "nPr") {
      if (values.length !== 2) throw new Error(`${name} requires two arguments`);
      return combination(values[0], values[1], name === "nPr");
    }
    if (values.length !== 1) throw new Error(`${name} requires one argument`);
    const x = values[0];
    switch (name) {
      case "sin": return Math.sin(toRadians(x));
      case "cos": return Math.cos(toRadians(x));
      case "tan":
        if (Math.abs(Math.cos(toRadians(x))) < 1e-14) throw new Error("Tangent is undefined at this angle");
        return Math.tan(toRadians(x));
      case "asin": return fromRadians(Math.asin(x));
      case "acos": return fromRadians(Math.acos(x));
      case "atan": return fromRadians(Math.atan(x));
      case "sinh": return Math.sinh(x);
      case "cosh": return Math.cosh(x);
      case "tanh": return Math.tanh(x);
      case "log": if (x <= 0) throw new Error("log requires a positive value"); return Math.log10(x);
      case "ln": if (x <= 0) throw new Error("ln requires a positive value"); return Math.log(x);
      case "sqrt": if (x < 0) throw new Error("√ requires a non-negative value"); return Math.sqrt(x);
      case "cbrt": return Math.cbrt(x);
      case "abs": return Math.abs(x);
      case "exp": return Math.exp(x);
      default: throw new Error(`Unknown function: ${name}`);
    }
  }

  function evaluate(source) {
    const tokens = tokenize(source);
    let cursor = 0;
    const peek = () => tokens[cursor];
    const take = () => tokens[cursor++];
    function primary() {
      const token = take();
      if (token === undefined) throw new Error("Incomplete expression");
      if (token === "+" || token === "-") {
        const value = primary();
        return token === "-" ? -value : value;
      }
      if (token === "(") {
        const value = sum();
        if (take() !== ")") throw new Error("Missing closing parenthesis");
        return value;
      }
      if (/^(?:\d|\.)/.test(token)) {
        const value = Number(token);
        if (!Number.isFinite(value)) throw new Error("Invalid number");
        return value;
      }
      if (token === "pi") return Math.PI;
      if (token === "e") return Math.E;
      if (token === "Ans") return answer;
      if (functionNames.has(token)) {
        if (take() !== "(") throw new Error(`${token} must be followed by parentheses`);
        const args = [sum()];
        while (peek() === ",") { take(); args.push(sum()); }
        if (take() !== ")") throw new Error("Missing closing parenthesis");
        return callFunction(token, args);
      }
      throw new Error(`Unexpected token: ${token}`);
    }
    function postfix() {
      let value = primary();
      while (peek() === "!" || peek() === "%") {
        const op = take();
        value = op === "!" ? factorial(value) : value / 100;
      }
      return value;
    }
    function power() {
      let value = postfix();
      if (peek() === "^") { take(); value = Math.pow(value, unary()); }
      return value;
    }
    function unary() { return peek() === "+" || peek() === "-" ? primaryUnary() : power(); }
    function primaryUnary() {
      const op = take();
      const value = unary();
      return op === "-" ? -value : value;
    }
    function product() {
      let value = unary();
      while (["*", "/", "mod"].includes(peek())) {
        const op = take();
        const right = unary();
        if (op === "/" && right === 0) throw new Error("Cannot divide by zero");
        if (op === "mod" && right === 0) throw new Error("Cannot take modulus by zero");
        value = op === "*" ? value * right : op === "/" ? value / right : value % right;
      }
      return value;
    }
    function sum() {
      let value = product();
      while (peek() === "+" || peek() === "-") {
        const op = take();
        const right = product();
        value = op === "+" ? value + right : value - right;
      }
      return value;
    }
    const result = sum();
    if (cursor !== tokens.length) throw new Error(`Unexpected token: ${peek()}`);
    if (!Number.isFinite(result)) throw new Error("Result is outside the finite range");
    return result;
  }

  function updateDisplay() {
    expressionView.textContent = expression || "";
    $("#memoryIndicator").classList.toggle("active", memory !== 0);
    $("#shiftIndicator").classList.toggle("active", shifted);
    $("#alphaIndicator").classList.toggle("active", alpha);
  }

  function beep() {
    if (soundMuted) return;
    try {
      if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const context = audioContext;
      if (context.state === "suspended") context.resume().catch(() => {});
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 620;
      gain.gain.setValueAtTime(.035, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + .045);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.start(); oscillator.stop(context.currentTime + .05);
    } catch (error) {
      messageView.textContent = "AUDIO UNAVAILABLE";
    }
  }

  function addHistory(input, output) {
    history.unshift({ input, output, value: answer });
    history = history.slice(0, 40);
    $("#historyCount").textContent = String(history.length).padStart(2, "0");
    renderHistory();
  }

  function calculate() {
    if (!expression.trim()) return;
    try {
      const value = evaluate(expression);
      const output = format(value);
      previousView.textContent = expression;
      resultView.textContent = output;
      answer = value;
      addHistory(expression, output);
      messageView.textContent = "CALCULATION COMPLETE";
      justEvaluated = true;
      shifted = false;
      updateDisplay();
    } catch (error) {
      messageView.textContent = error.message.toUpperCase();
      resultView.textContent = "ERROR";
      resultView.classList.add("error");
      window.setTimeout(() => resultView.classList.remove("error"), 800);
    }
  }

  function insert(value) {
    if (justEvaluated && (/^(?:\d|\.)/.test(value) || value === "pi" || value === "e")) expression = "";
    justEvaluated = false;
    if (shifted) {
      const inverse = { "sin(": "asin(", "cos(": "acos(", "tan(": "atan(", "log(": "10^(", "ln(": "exp(" };
      value = inverse[value] || value;
      shifted = false;
    } else if (alpha) {
      const alternate = { "sin(": "sinh(", "cos(": "cosh(", "tan(": "tanh(", "log(": "ln(", "nCr(": "nPr(", "pi": "e" };
      value = alternate[value] || value;
      alpha = false;
    }
    expression += value;
    messageView.textContent = "READY TO COMPUTE";
    resultView.textContent = "0";
    updateDisplay();
  }

  function renderHistory() {
    const list = $("#historyList");
    if (!history.length) {
      list.innerHTML = '<p class="empty-state">Your calculations will appear here.</p>';
      return;
    }
    list.innerHTML = history.map((item, index) => `<button class="history-item" data-history-index="${index}"><div class="history-expression">${escapeHtml(item.input)}</div><div class="history-result">= ${escapeHtml(item.output)}</div></button>`).join("");
    list.querySelectorAll("[data-history-index]").forEach((button) => button.addEventListener("click", () => {
      const item = history[Number(button.dataset.historyIndex)];
      expression = item.input; answer = item.value; justEvaluated = false; updateDisplay();
      $("#historyPanel").classList.remove("open");
    }));
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  function setToolForm() {
    const type = $("#toolSelect").value;
    const form = $("#toolForm");
    const field = (label, placeholder, id, value = "") => `<label class="tool-field">${label}<input class="tool-input" id="${id}" value="${value}" placeholder="${placeholder}"></label>`;
    const row = (content) => `<div class="tool-row">${content}</div>`;
    const submit = '<button class="tool-submit" type="submit">COMPUTE ↗</button>';
    let content = "";
    if (type === "complex") {
      content = row(field("COMPLEX NUMBER A  ·  a + bi", "3+2i", "complexA", "3+2i") + field("COMPLEX NUMBER B", "1−4i", "complexB", "1-4i")) +
        '<label class="tool-field">OPERATION<select class="tool-input" id="complexOp"><option value="add">Add</option><option value="subtract">Subtract</option><option value="multiply">Multiply</option><option value="divide">Divide</option></select></label>' + submit;
    } else if (type === "matrix") {
      content = field("MATRIX A  ·  ROWS SEPARATED BY ;", "1,2;3,4", "matrixA", "1,2;3,4") +
        field("MATRIX B  ·  FOR ADD / MULTIPLY", "5,6;7,8", "matrixB", "5,6;7,8") +
        '<label class="tool-field">OPERATION<select class="tool-input" id="matrixOp"><option value="det">Determinant of A</option><option value="inverse">Inverse of A</option><option value="transpose">Transpose A</option><option value="add">A + B</option><option value="multiply">A × B</option><option value="transform">4D transform vector [x,y,z,w]</option></select></label>' +
        field("VECTOR  ·  TRANSFORM ONLY", "1,0,0,1", "matrixVector", "1,0,0,1") + submit;
    } else if (type === "vector") {
      content = field("VECTOR A  ·  x,y,z,w", "1,2,3,4", "vectorA", "1,2,3,4") +
        field("VECTOR B  ·  x,y,z,w", "4,3,2,1", "vectorB", "4,3,2,1") +
        '<label class="tool-field">OPERATION<select class="tool-input" id="vectorOp"><option value="add">A + B</option><option value="subtract">A − B</option><option value="dot">Dot product</option><option value="norm">Magnitude of A</option><option value="scale">Scale A</option></select></label>' +
        field("SCALE FACTOR", "2", "vectorScale", "2") + submit;
    } else if (type === "stats") {
      content = field("DATA SET  ·  COMMA SEPARATED", "4, 8, 15, 16, 23, 42", "statsData", "4,8,15,16,23,42") +
        '<label class="tool-field">STATISTIC<select class="tool-input" id="statsOp"><option value="summary">Mean · median · mode</option><option value="population">Population standard deviation</option><option value="sample">Sample standard deviation</option></select></label>' + submit;
    } else {
      content = field("EQUATION  ·  USE x, e.g. x^2-2", "x^2-2", "solverExpr", "x^2-2") +
        row(field("LOWER BOUND", "0", "solverLow", "0") + field("UPPER BOUND", "2", "solverHigh", "2")) +
        '<p class="empty-state" style="margin:0;padding:0;text-align:left">Finds a numerical root by bisection. The interval must bracket a sign change.</p>' + submit;
    }
    form.innerHTML = content;
  }

  function parseComplex(text) {
    const normalized = text.replace(/\s+/g, "").replace(/−/g, "-");
    const imaginary = /i$/i.test(normalized);
    const value = imaginary ? normalized.slice(0, -1) : normalized;
    let realText = value, imagText = "0";
    if (imaginary) {
      let separator = -1;
      for (let i = 1; i < value.length; i++) {
        if ((value[i] === "+" || value[i] === "-") && value[i - 1].toLowerCase() !== "e") separator = i;
      }
      if (separator >= 0) {
        realText = value.slice(0, separator);
        imagText = value.slice(separator);
      } else {
        realText = "0";
        imagText = value;
      }
      if (imagText === "" || imagText === "+") imagText = "1";
      if (imagText === "-") imagText = "-1";
    }
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(realText) ||
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(imagText)) {
      throw new Error("Enter a complex value like 3+2i or -i");
    }
    const result = { re: Number(realText), im: Number(imagText) };
    if (!Number.isFinite(result.re) || !Number.isFinite(result.im)) throw new Error("Invalid complex number");
    return result;
  }

  function formatComplex(value) {
    const re = Math.abs(value.re) < 1e-12 ? 0 : value.re;
    const im = Math.abs(value.im) < 1e-12 ? 0 : value.im;
    if (im === 0) return format(re);
    const imagText = `${Math.abs(im) === 1 ? "" : format(Math.abs(im))}i`;
    return `${re === 0 ? "" : format(re)}${im < 0 ? "−" : re === 0 ? "" : "+"}${imagText}`;
  }

  function parseMatrix(id) {
    const rows = $(`#${id}`).value.split(";").map((row) => row.split(",").map((v) => Number(v.trim())));
    if (!rows.length || rows.some((row) => !row.length || row.some((value) => !Number.isFinite(value))) || rows.some((row) => row.length !== rows[0].length)) throw new Error("Matrix must be rectangular numeric rows separated by semicolons");
    return rows;
  }

  function determinant(matrix) {
    if (matrix.length !== matrix[0].length) throw new Error("Determinant requires a square matrix");
    const a = matrix.map((row) => row.slice());
    let det = 1;
    for (let col = 0; col < a.length; col++) {
      let pivot = col;
      for (let row = col + 1; row < a.length; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
      if (Math.abs(a[pivot][col]) < 1e-12) return 0;
      if (pivot !== col) { [a[pivot], a[col]] = [a[col], a[pivot]]; det *= -1; }
      const value = a[col][col]; det *= value;
      for (let row = col + 1; row < a.length; row++) {
        const factor = a[row][col] / value;
        for (let j = col + 1; j < a.length; j++) a[row][j] -= factor * a[col][j];
      }
    }
    return det;
  }

  function inverse(matrix) {
    if (matrix.length !== matrix[0].length) throw new Error("Inverse requires a square matrix");
    const n = matrix.length, a = matrix.map((row, i) => row.concat(row.map((_, j) => i === j ? 1 : 0)));
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let row = col + 1; row < n; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
      if (Math.abs(a[pivot][col]) < 1e-12) throw new Error("This matrix is singular and has no inverse");
      [a[pivot], a[col]] = [a[col], a[pivot]];
      const divisor = a[col][col];
      for (let j = 0; j < 2 * n; j++) a[col][j] /= divisor;
      for (let row = 0; row < n; row++) if (row !== col) {
        const factor = a[row][col];
        for (let j = 0; j < 2 * n; j++) a[row][j] -= factor * a[col][j];
      }
    }
    return a.map((row) => row.slice(n));
  }

  function runAdvanced(event) {
    event.preventDefault();
    const type = $("#toolSelect").value;
    const output = $("#toolResult");
    try {
      let result;
      if (type === "complex") {
        const a = parseComplex($("#complexA").value), b = parseComplex($("#complexB").value);
        const op = $("#complexOp").value;
        if (op === "add") result = { re: a.re + b.re, im: a.im + b.im };
        if (op === "subtract") result = { re: a.re - b.re, im: a.im - b.im };
        if (op === "multiply") result = { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
        if (op === "divide") {
          const d = b.re * b.re + b.im * b.im;
          if (!d) throw new Error("Cannot divide by zero");
          result = { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
        }
        result = formatComplex(result);
      } else if (type === "matrix") {
        const a = parseMatrix("matrixA"), op = $("#matrixOp").value;
        if (op === "det") result = format(determinant(a));
        if (op === "inverse") result = inverse(a).map((row) => row.map(format).join(", ")).join("\n");
        if (op === "transpose") result = a[0].map((_, col) => a.map((row) => format(row[col])).join(", ")).join("\n");
        if (op === "add" || op === "multiply") {
          const b = parseMatrix("matrixB");
          if (op === "add") {
            if (a.length !== b.length || a[0].length !== b[0].length) throw new Error("Addition requires equal matrix dimensions");
            result = a.map((row, i) => row.map((v, j) => format(v + b[i][j])).join(", ")).join("\n");
          } else {
            if (a[0].length !== b.length) throw new Error("Matrix dimensions are incompatible for multiplication");
            result = a.map((row) => b[0].map((_, j) => format(row.reduce((sum, value, k) => sum + value * b[k][j], 0))).join(", ")).join("\n");
          }
        }
        if (op === "transform") {
          const vector = $("#matrixVector").value.split(",").map(Number);
          if (a.length !== 4 || a[0].length !== 4 || vector.length !== 4 || vector.some((x) => !Number.isFinite(x))) throw new Error("4D transform requires a 4×4 matrix and four numeric vector values");
          result = a.map((row) => format(row.reduce((sum, value, i) => sum + value * vector[i], 0))).join(", ");
        }
      } else if (type === "vector") {
        const a = $("#vectorA").value.split(",").map(Number), b = $("#vectorB").value.split(",").map(Number);
        if (a.length !== 4 || a.concat(b).some((value) => !Number.isFinite(value))) throw new Error("Enter four numeric coordinates for vector A and B");
        const op = $("#vectorOp").value;
        if (op !== "norm" && a.length !== b.length) throw new Error("Vectors must have matching dimensions");
        if (op === "add") result = a.map((v, i) => format(v + b[i])).join(", ");
        if (op === "subtract") result = a.map((v, i) => format(v - b[i])).join(", ");
        if (op === "dot") result = format(a.reduce((sum, v, i) => sum + v * b[i], 0));
        if (op === "norm") result = format(Math.hypot(...a));
        if (op === "scale") {
          const factor = Number($("#vectorScale").value);
          if (!Number.isFinite(factor)) throw new Error("Scale must be a number");
          result = a.map((v) => format(v * factor)).join(", ");
        }
      } else if (type === "stats") {
        const values = $("#statsData").value.split(",").map((x) => Number(x.trim()));
        if (!values.length || values.some((value) => !Number.isFinite(value))) throw new Error("Enter a comma-separated list of numbers");
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        const sorted = values.slice().sort((x, y) => x - y);
        const mid = Math.floor(sorted.length / 2);
        const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        const frequencies = new Map(); values.forEach((v) => frequencies.set(v, (frequencies.get(v) || 0) + 1));
        const maxFrequency = Math.max(...frequencies.values());
        const modes = maxFrequency === 1 ? [] : [...frequencies].filter(([, count]) => count === maxFrequency).map(([v]) => format(v));
        const op = $("#statsOp").value;
        if (op === "summary") result = `Mean  ${format(mean)}\nMedian  ${format(median)}\nMode  ${modes.length ? modes.join(", ") : "none"}`;
        else {
          if (op === "sample" && values.length < 2) throw new Error("Sample standard deviation requires at least two values");
          const denominator = op === "sample" ? values.length - 1 : values.length;
          result = format(Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / denominator));
        }
      } else {
        const source = $("#solverExpr").value;
        const low = Number($("#solverLow").value), high = Number($("#solverHigh").value);
        if (!Number.isFinite(low) || !Number.isFinite(high) || low >= high) throw new Error("Bounds must be finite and lower must be less than upper");
        const f = (x) => evaluate(source.replace(/\bx\b/gi, `(${x})`));
        let left = low, right = high, fLeft = f(left), fRight = f(right);
        if (fLeft === 0) result = format(left);
        else if (fRight === 0) result = format(right);
        else {
          if (Math.sign(fLeft) === Math.sign(fRight)) throw new Error("The interval does not bracket a root (endpoint signs must differ)");
          for (let i = 0; i < 100; i++) {
            const mid = (left + right) / 2, fMid = f(mid);
            if (Math.abs(fMid) < 1e-12 || Math.abs(right - left) < 1e-12) { left = right = mid; break; }
            if (Math.sign(fMid) === Math.sign(fLeft)) { left = mid; fLeft = fMid; } else { right = mid; fRight = fMid; }
          }
          result = `x ≈ ${format((left + right) / 2)}`;
        }
      }
      output.textContent = String(result);
      output.classList.remove("error");
    } catch (error) {
      output.textContent = error.message;
      output.classList.add("error");
    }
  }

  document.querySelectorAll("[data-insert]").forEach((button) => button.addEventListener("click", () => {
    beep(); button.classList.add("pressed"); window.setTimeout(() => button.classList.remove("pressed"), 120);
    insert(button.dataset.insert);
  }));
  document.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => {
    beep(); button.classList.add("pressed"); window.setTimeout(() => button.classList.remove("pressed"), 120);
    const action = button.dataset.action;
    if (action === "shift") { shifted = !shifted; alpha = false; }
    else if (action === "alpha") { alpha = !alpha; shifted = false; }
    else if (action === "clear") { expression = ""; resultView.textContent = "0"; messageView.textContent = "CLEARED"; justEvaluated = false; }
    else if (action === "delete") { expression = expression.slice(0, -1); justEvaluated = false; }
    else if (action === "equals") calculate();
    else if (action === "sign") {
      if (!expression) expression = "-";
      else if (expression === "-") expression = "";
      else if (expression.startsWith("-(") && expression.endsWith(")")) expression = expression.slice(2, -1);
      else expression = `-(${expression})`;
      justEvaluated = false;
    }
    else if (action === "memory-clear") { memory = 0; messageView.textContent = "MEMORY CLEARED"; }
    else if (action === "memory-recall") insert(format(memory));
    else if (action === "memory-add" || action === "memory-subtract") {
      try { memory += (action === "memory-add" ? 1 : -1) * (expression ? evaluate(expression) : answer); messageView.textContent = "MEMORY UPDATED"; }
      catch (error) { messageView.textContent = error.message.toUpperCase(); }
    }
    updateDisplay();
  }));

  $("#angleMode").addEventListener("click", () => {
    angleMode = angleMode === "DEG" ? "RAD" : angleMode === "RAD" ? "GRAD" : "DEG";
    $("#angleMode").innerHTML = `${angleMode} <b>⌄</b>`;
  });
  $("#angleMode").addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") $("#angleMode").click(); });
  $("#copyResult").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(resultView.textContent); messageView.textContent = "RESULT COPIED"; }
    catch (error) { messageView.textContent = "CLIPBOARD UNAVAILABLE"; }
  });
  $("#soundToggle").addEventListener("click", (event) => {
    soundMuted = !soundMuted;
    event.currentTarget.setAttribute("aria-pressed", String(soundMuted));
    event.currentTarget.querySelector("b").textContent = soundMuted ? "OFF" : "ON";
  });
  const themeToggle = $("#themeToggle");
  const themeMenu = $("#themeMenu");
  const themeOptions = [...document.querySelectorAll("[data-theme-option]")];
  const availableThemes = new Set(themeOptions.map((option) => option.dataset.themeOption));
  let themeAnimationTimer;

  function closeThemeMenu() {
    themeMenu.hidden = true;
    themeToggle.setAttribute("aria-expanded", "false");
  }

  function applyTheme(theme, animate) {
    if (!availableThemes.has(theme)) return;
    const changed = document.body.dataset.theme !== theme;
    document.body.dataset.theme = theme;
    themeOptions.forEach((option) => {
      const selected = option.dataset.themeOption === theme;
      option.setAttribute("aria-checked", String(selected));
      option.tabIndex = selected ? 0 : -1;
    });
    if (animate && changed) {
      document.body.classList.remove("theme-changing");
      window.clearTimeout(themeAnimationTimer);
      void document.body.offsetWidth;
      document.body.classList.add("theme-changing");
      themeAnimationTimer = window.setTimeout(() => document.body.classList.remove("theme-changing"), 760);
    }
    if (changed) {
      try {
        localStorage.setItem("agniv-calculator-theme", theme);
      } catch (error) {
        messageView.textContent = "THEME CHANGED · STORAGE UNAVAILABLE";
      }
    }
  }

  try {
    const savedTheme = localStorage.getItem("agniv-calculator-theme");
    if (savedTheme && availableThemes.has(savedTheme)) document.body.dataset.theme = savedTheme;
  } catch (error) {
    messageView.textContent = "THEME STORAGE UNAVAILABLE";
  }
  applyTheme(document.body.dataset.theme || "midnight", false);

  themeToggle.addEventListener("click", () => {
    const opening = themeMenu.hidden;
    themeMenu.hidden = !opening;
    themeToggle.setAttribute("aria-expanded", String(opening));
    if (opening) themeMenu.querySelector('[aria-checked="true"]').focus();
  });
  themeOptions.forEach((option) => option.addEventListener("click", () => {
    applyTheme(option.dataset.themeOption, true);
    closeThemeMenu();
    themeToggle.focus();
  }));
  themeMenu.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = themeOptions.indexOf(document.activeElement);
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? themeOptions.length - 1
      : (currentIndex + (event.key === "ArrowDown" ? 1 : -1) + themeOptions.length) % themeOptions.length;
    themeOptions[nextIndex].focus();
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".theme-control")) closeThemeMenu();
  });
  $("#historyToggle").addEventListener("click", () => {
    $("#advancedPanel").classList.remove("open");
    $("#historyPanel").classList.toggle("open");
    $("#historyPanel").setAttribute("aria-hidden", String(!$("#historyPanel").classList.contains("open")));
  });
  $("#advancedToggle").addEventListener("click", () => {
    $("#historyPanel").classList.remove("open");
    $("#advancedPanel").classList.toggle("open");
    $("#advancedPanel").setAttribute("aria-hidden", String(!$("#advancedPanel").classList.contains("open")));
  });
  document.querySelectorAll("[data-close-panel]").forEach((button) => button.addEventListener("click", () => button.closest(".side-panel").classList.remove("open")));
  $("#clearHistory").addEventListener("click", () => { history = []; $("#historyCount").textContent = "00"; renderHistory(); });
  $("#toolSelect").addEventListener("change", () => { setToolForm(); $("#toolResult").textContent = "Enter values and compute."; $("#toolResult").classList.remove("error"); });
  $("#toolForm").addEventListener("submit", runAdvanced);
  setToolForm();

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches("input, select, textarea")) return;
    if (event.key === "Escape" && !themeMenu.hidden) { closeThemeMenu(); themeToggle.focus(); return; }
    if (event.key === "Enter" || event.key === "=") { event.preventDefault(); calculate(); }
    else if (event.key === "Escape") { expression = ""; resultView.textContent = "0"; messageView.textContent = "CLEARED"; updateDisplay(); }
    else if (event.key === "Backspace") { expression = expression.slice(0, -1); updateDisplay(); }
    else if (/^[0-9.]$/.test(event.key)) insert(event.key);
    else if (["+", "-", "*", "/", "^", "(", ")", "%", "!"].includes(event.key)) insert(event.key);
  });
  updateDisplay();
})();
