import { linkMentions } from "@chat-studio/contracts";
import { CheckIcon, CopyIcon, FileIcon, FolderIcon } from "lucide-react";
import { type ComponentProps, memo, useRef, useState } from "react";
import ReactMarkdown, {
  type Components,
  defaultUrlTransform,
} from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

import { cn } from "~/lib/utils";

import { Tip } from "./tip";
import { Button } from "./ui/button";

export function CopyButton({
  text,
  label = "Copy",
}: {
  text: () => string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      aria-label={copied ? "Copied" : label}
      onClick={() => {
        void navigator.clipboard.writeText(text()).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

function CodeBlock({ children }: ComponentProps<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const code = children as { props?: { className?: string } } | undefined;
  const language =
    /language-([\w-]+)/.exec(code?.props?.className ?? "")?.[1] ?? "text";
  return (
    <div className="my-3 overflow-hidden rounded-lg border bg-code">
      <div className="flex h-8 items-center justify-between border-b ps-3 pe-1 font-mono text-2xs text-muted-foreground">
        {language}
        <CopyButton
          text={() => ref.current?.textContent ?? ""}
          label="Copy code"
        />
      </div>
      <pre
        ref={ref}
        className="overflow-x-auto px-3 py-2.5 font-mono text-[0.8125rem] leading-relaxed"
      >
        {children}
      </pre>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock,
  a: ({ children, href }) => {
    const path = href?.startsWith("mention:") && decodeURI(href.slice(8));
    if (!path) {
      return (
        <a href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      );
    }
    const Icon = /\.\w+$/.test(path) ? FileIcon : FolderIcon;
    return (
      <Tip label={path}>
        <span className="mx-0.5 inline-flex items-center gap-1 rounded-md bg-foreground/10 px-1.5 align-baseline text-[0.9em] leading-6 font-medium">
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          {children}
        </span>
      </Tip>
    );
  },
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
  // A remote picture would tell its host that the message was read, so it stays a link.
  img: ({ src, alt }) => (
    <a href={String(src)} target="_blank" rel="noreferrer">
      {alt || String(src)}
    </a>
  ),
};

export const Markdown = memo(function Markdown({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <div className={cn("markdown", className)} dir="auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={components}
        urlTransform={(url) =>
          url.startsWith("mention:") ? url : defaultUrlTransform(url)
        }
      >
        {linkMentions(children)}
      </ReactMarkdown>
    </div>
  );
});
