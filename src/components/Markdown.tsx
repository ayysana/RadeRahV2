import { useMemo, type ReactNode } from "react";
import { parseBlocks, type Block, type CapSeg } from "../lib/md";
import { safeUrl } from "../lib/safeUrl";

/* ================= نمایش‌دهندهٔ امن Markdown =================
   خروجی تجزیه‌گر lib/md.ts را به کامپوننت‌های React تبدیل می‌کند؛
   هیچ HTML خام و dangerouslySetInnerHTML در کار نیست و پیوندهای بیرونی
   در تب جدید و با rel امن باز می‌شوند. */

/* ---------- قالب‌بندی درون‌خطی: **پررنگ**، [متن](نشانی) و `کد` ---------- */
export function Inline({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: ReactNode[] = [];
    const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let k = 0;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      if (m[1] !== undefined) {
        out.push(<strong key={k++}>{m[1]}</strong>);
      } else if (m[2] !== undefined) {
        const href = safeUrl(m[3]);
        // an article link is only a link when it is a navigable address; anything else stays text
        out.push(
          href ? (
            <a key={k++} href={href} target="_blank" rel="noopener noreferrer">
              {m[2]}
            </a>
          ) : (
            <span key={k++}>{m[2]}</span>
          ),
        );
      } else if (m[4] !== undefined) {
        out.push(<code key={k++}>{m[4]}</code>);
      }
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }, [text]);
  return <>{parts}</>;
}

/* ---------- زیرنویس شکل‌ها: متن + پیوند ---------- */
function CaptionLine({ segs }: { segs: CapSeg[] }) {
  return (
    <>
      {segs.map((s, i) => {
        const href = "link" in s ? safeUrl(s.link.url) : undefined;
        return href ? (
          <a key={i} href={href} target="_blank" rel="noopener noreferrer">
            {("link" in s && s.link.text) || ""}
          </a>
        ) : (
          <span key={i}>{"link" in s ? s.link.text : s.text}</span>
        );
      })}
    </>
  );
}

/* ---------- شکل (تصویر + زیرنویس) ---------- */
function Fig({ block }: { block: Extract<Block, { t: "fig" }> }) {
  const { img, caption } = block;
  // markdown is stored text: the same http(s)/in-app-path gate as every other outbound URL —
  // an image src from stored markdown is exactly as dangerous as an href
  const src = safeUrl(img.src);
  const srcset = img.srcset?.filter((s) => safeUrl(s.url)).map((s) => `${safeUrl(s.url)} ${s.w}`);
  if (!src) return null; // an image with no acceptable source renders as nothing
  return (
    <figure>
      <img
        src={src}
        srcSet={srcset?.join(", ")}
        sizes="(max-width: 820px) 92vw, 730px"
        width={img.width}
        height={img.height}
        alt={img.alt ?? ""}
        loading="lazy"
        decoding="async"
      />
      {caption.length > 0 && (
        <figcaption>
          {caption.map((line, i) => (
            <span key={i} className="block">
              <CaptionLine segs={line} />
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}

/* ---------- رندر بلوک‌ها ---------- */
function renderBlock(
  block: Block,
  i: number,
  widgets: Record<string, ReactNode> | undefined,
): ReactNode {
  switch (block.t) {
    case "h2":
      return <h2 key={i} id={block.id}><Inline text={block.text} /></h2>;
    case "h3":
      return <h3 key={i} id={block.id}><Inline text={block.text} /></h3>;
    case "p":
      return <p key={i}><Inline text={block.text} /></p>;
    case "quote":
      return (
        <blockquote key={i}>
          <p><Inline text={block.text} /></p>
        </blockquote>
      );
    case "ul":
      return (
        <ul key={i}>
          {block.items.map((it, j) => (
            <li key={j}><Inline text={it} /></li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol key={i}>
          {block.items.map((it, j) => (
            <li key={j}><Inline text={it} /></li>
          ))}
        </ol>
      );
    case "callout":
      return (
        <aside key={i} className={block.kind === "فرمول" ? "rr-formula" : "rr-note"}>
          <Inline text={block.text} />
        </aside>
      );
    case "fig":
      return <Fig key={i} block={block} />;
    case "code":
      return (
        <pre key={i}>
          <code>{block.text}</code>
        </pre>
      );
    case "table":
      return (
        <div key={i} className="rr-table-wrap">
          <table>
            <thead>
              <tr>
                {block.head.map((h, j) => (
                  <th key={j}><Inline text={h} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td key={k}><Inline text={c} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "widget":
      return (
        <div key={i} className="rr-widget">
          {widgets?.[block.marker] ?? null}
        </div>
      );
    default:
      return null;
  }
}

export default function Markdown({
  md, widgets, className = "",
}: {
  md: string;
  /* کلید = متن داخل \[...\] در متن مقاله؛ مقدار = ویجت React */
  widgets?: Record<string, ReactNode>;
  className?: string;
}) {
  const blocks = useMemo(() => parseBlocks(md), [md]);
  return <div className={className}>{blocks.map((b, i) => renderBlock(b, i, widgets))}</div>;
}
