/**
 * Сайт отвечает не JSON, а JavaScript-кодом. eval в Workers запрещён,
 * поэтому литералы (строки, числа, объекты, массивы) разбираются здесь.
 */
export type Js = string | number | boolean | null | Js[] | { [key: string]: Js };

const WORD = /[A-Za-z_$][\w$]*/y;
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const SPACE = /\s*/y;
const ESCAPE = /\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))/g;
const SIMPLE: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", "\n": "", "\r\n": "" };

export class JsReader {
  constructor(
    private readonly src: string,
    public pos = 0,
  ) {}

  private match(re: RegExp): string | undefined {
    re.lastIndex = this.pos;
    const m = re.exec(this.src);
    if (!m) return undefined;
    this.pos = re.lastIndex;
    return m[0];
  }

  private take(ch: string): boolean {
    this.match(SPACE);
    if (this.src[this.pos] !== ch) return false;
    this.pos++;
    return true;
  }

  expect(ch: string): void {
    if (!this.take(ch)) throw new Error(`Ожидался символ ${ch} на позиции ${this.pos}`);
  }

  private string(quote: string): string {
    const start = ++this.pos;
    let end = this.src.indexOf(quote, start);
    for (; end !== -1; end = this.src.indexOf(quote, end + 1)) {
      let slashes = 0;
      while (this.src[end - 1 - slashes] === "\\" && end - 1 - slashes >= start) slashes++;
      if (slashes % 2 === 0) break;
    }
    if (end === -1) throw new Error("Незакрытая строка");
    this.pos = end + 1;
    const raw = this.src.slice(start, end);
    if (!raw.includes("\\")) return raw;
    // Самый частый случай — экранированные кавычки; нативная замена на порядок быстрее функции
    if (!/\\[^"'/]/.test(raw)) return raw.replace(/\\/g, "");
    return raw.replace(ESCAPE, (_, u?: string, x?: string, c?: string) => (u || x ? String.fromCharCode(parseInt((u ?? x)!, 16)) : (SIMPLE[c!] ?? c!)));
  }

  private list(close: string): Js[] {
    const out: Js[] = [];
    while (!this.take(close)) {
      out.push(this.value());
      if (!this.take(",")) {
        this.expect(close);
        break;
      }
    }
    return out;
  }

  value(): Js {
    let left = this.single();
    while (typeof left === "string" && this.take("+")) left += String(this.single());
    return left;
  }

  private single(): Js {
    this.match(SPACE);
    const ch = this.src[this.pos];
    if (ch === "'" || ch === '"') return this.string(ch);
    if (ch === "[") {
      this.pos++;
      return this.list("]");
    }
    if (ch === "{") {
      this.pos++;
      const out: { [key: string]: Js } = {};
      while (!this.take("}")) {
        this.match(SPACE);
        const q = this.src[this.pos];
        const key = q === "'" || q === '"' ? this.string(q) : (this.match(WORD) ?? this.match(NUMBER));
        if (key === undefined) throw new Error(`Нет ключа объекта на позиции ${this.pos}`);
        this.expect(":");
        out[key] = this.value();
        if (!this.take(",")) {
          this.expect("}");
          break;
        }
      }
      return out;
    }
    const num = this.match(NUMBER);
    if (num !== undefined) return Number(num);
    let word = this.match(WORD);
    if (word === "new") {
      this.match(SPACE);
      word = this.match(WORD);
    }
    if (word === "Array") {
      this.expect("(");
      return this.list(")");
    }
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null" || word === "undefined") return null;
    throw new Error(`Неизвестное значение на позиции ${this.pos}`);
  }
}
