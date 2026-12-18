import { Fragment, ReactNode } from 'react';

// Small, dependency-free highlighter for YAML / Jinja / INI.
function jinja(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\{\{.*?\}\}|\{%.*?%\})/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<span key={key + i++} className="hl-jinja">{m[0]}</span>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function value(v: string, key: string): ReactNode {
  if (/^\s*(true|false|yes|no)\s*$/.test(v)) return <span className="hl-bool">{v}</span>;
  if (/^\s*-?\d+(\.\d+)?\s*$/.test(v)) return <span className="hl-num">{v}</span>;
  if (/^\s*["']/.test(v)) return <span className="hl-str">{jinja(v, key)}</span>;
  return <span className="hl-val">{jinja(v, key)}</span>;
}

function yamlLine(line: string, n: number): ReactNode {
  const k = `l${n}`;
  if (/^\s*#/.test(line)) return <span className="hl-comment">{line}</span>;
  if (/^---\s*$/.test(line)) return <span className="hl-comment">{line}</span>;
  const m = line.match(/^(\s*)(- )?([\w.\-/]+)(:)(\s.*)?$/);
  if (m) {
    const [, ind, dash, key, colon, rest] = m;
    const isModule = /^ansible\.(builtin|posix)\./.test(key);
    return (
      <>
        {ind}
        {dash && <span className="hl-dash">{dash}</span>}
        <span className={isModule ? 'hl-module' : key === 'name' ? 'hl-name' : 'hl-key'}>{key}</span>
        {colon}
        {rest !== undefined && value(rest, k)}
      </>
    );
  }
  const d = line.match(/^(\s*)(- )(.*)$/);
  if (d) {
    return (
      <>
        {d[1]}
        <span className="hl-dash">{d[2]}</span>
        {value(d[3], k)}
      </>
    );
  }
  return <>{jinja(line, k)}</>;
}

function iniLine(line: string): ReactNode {
  if (/^\s*[#;]/.test(line)) return <span className="hl-comment">{line}</span>;
  if (/^\s*\[.*\]\s*$/.test(line)) return <span className="hl-section">{line}</span>;
  const m = line.match(/^(\s*\S+)(\s.*)?$/);
  if (m) {
    return (
      <>
        <span className="hl-key">{m[1]}</span>
        {m[2] && <span className="hl-val">{m[2]}</span>}
      </>
    );
  }
  return line;
}

export function CodeView({ path, text }: { path: string; text: string }) {
  const isYaml = /\.ya?ml$/.test(path);
  const isIni = /\.(ini|cfg)$/.test(path);
  const lines = text.replace(/\n$/, '').split('\n');
  return (
    <pre className="code">
      {lines.map((l, i) => (
        <Fragment key={i}>
          <span className="ln">{String(i + 1).padStart(3)}</span>
          {isYaml ? yamlLine(l, i) : isIni ? iniLine(l) : jinja(l, `j${i}`)}
          {'\n'}
        </Fragment>
      ))}
    </pre>
  );
}
