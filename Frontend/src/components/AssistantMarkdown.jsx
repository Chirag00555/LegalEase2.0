import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function getSafeHref(href) {
  if (!href || typeof href !== "string") return null;
  const trimmed = href.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed, "https://legalease.invalid");
    if (trimmed.startsWith("/") || trimmed.startsWith("#")) {
      return null;
    }
    return SAFE_URL_PROTOCOLS.has(parsed.protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

const markdownComponents = {
  h1: ({ children }) => (
    <h2 className="mt-4 mb-2 first:mt-0 text-base font-semibold text-gray-900">
      {children}
    </h2>
  ),
  h2: ({ children }) => (
    <h3 className="mt-3.5 mb-1.5 first:mt-0 text-[15px] font-semibold text-gray-900">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-3 mb-1 first:mt-0 text-sm font-semibold text-gray-900">
      {children}
    </h4>
  ),
  h4: ({ children }) => (
    <h5 className="mt-2.5 mb-1 first:mt-0 text-sm font-medium text-gray-900">
      {children}
    </h5>
  ),
  p: ({ children }) => (
    <p className="mb-2.5 last:mb-0 leading-relaxed text-gray-800">{children}</p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-gray-900">{children}</strong>
  ),
  em: ({ children }) => <em className="italic text-gray-800">{children}</em>,
  ul: ({ children }) => (
    <ul className="mb-2.5 last:mb-0 list-disc pl-5 space-y-1 text-gray-800">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-2.5 last:mb-0 list-decimal pl-5 space-y-1 text-gray-800">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2.5 border-l-3 border-emerald-600/60 bg-emerald-50/60 pl-3 pr-2 py-1.5 text-gray-700 rounded-r">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-gray-200" />,
  table: ({ children }) => (
    <div className="my-3 w-full overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full border-collapse text-left text-xs sm:text-sm">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-gray-50 text-gray-900">{children}</thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-gray-200 bg-white">{children}</tbody>
  ),
  tr: ({ children }) => <tr className="border-b border-gray-200 last:border-b-0">{children}</tr>,
  th: ({ children }) => (
    <th className="px-3 py-2 font-semibold text-gray-900 whitespace-nowrap">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2 text-gray-700 align-top">{children}</td>
  ),
  pre: ({ children }) => (
    <pre className="my-2.5 overflow-x-auto rounded-lg bg-gray-900 p-3 text-xs leading-relaxed text-gray-100 font-mono">
      {children}
    </pre>
  ),
  code: ({ className, children }) => {
    const isBlock = Boolean(className) || String(children).includes("\n");
    if (isBlock) {
      return <code className="font-mono text-xs">{children}</code>;
    }
    return (
      <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[0.85em] text-gray-900">
        {children}
      </code>
    );
  },
  a: ({ href, children }) => {
    const safeHref = getSafeHref(href);
    if (!safeHref) {
      return <span className="text-gray-700">{children}</span>;
    }
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-emerald-700 underline underline-offset-2 hover:text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 rounded"
      >
        {children}
      </a>
    );
  },
};

export default function AssistantMarkdown({ content }) {
  return (
    <div className="text-sm leading-relaxed break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {content || ""}
      </ReactMarkdown>
    </div>
  );
}
