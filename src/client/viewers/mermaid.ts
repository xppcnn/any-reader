type MermaidApi = typeof import('mermaid')['default'];

let mermaidPromise: Promise<MermaidApi> | null = null;
let renderCounter = 0;
let queue: Promise<void> = Promise.resolve();

function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then((mod) => mod.default)
      .catch((error: unknown) => {
        mermaidPromise = null;
        throw error;
      });
  }
  return mermaidPromise;
}

function decodeSource(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function showError(block: HTMLElement, source: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const title = document.createElement('p');
  title.className = 'mermaid-error-message';
  title.textContent = `Mermaid 渲染失败：${message}`;
  const pre = document.createElement('pre');
  pre.className = 'mermaid-source';
  pre.textContent = source;
  block.replaceChildren(title, pre);
}

async function renderAll(container: HTMLElement, theme: 'light' | 'dark'): Promise<void> {
  if (!container.isConnected) return;
  const blocks = Array.from(container.querySelectorAll<HTMLElement>('[data-mermaid-source]'));
  if (blocks.length === 0) return;

  let mermaid: MermaidApi;
  try {
    mermaid = await loadMermaid();
  } catch (error) {
    if (!container.isConnected) return;
    for (const block of blocks) {
      showError(block, decodeSource(block.getAttribute('data-mermaid-source') ?? ''), error);
    }
    return;
  }
  if (!container.isConnected) return;

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: theme === 'dark' ? 'dark' : 'default',
    fontFamily: '"PingFang SC", "Noto Sans SC", sans-serif',
  });

  for (const block of blocks) {
    if (!container.isConnected || !block.isConnected) return;
    const source = decodeSource(block.getAttribute('data-mermaid-source') ?? '');
    const id = `any-reader-mermaid-${++renderCounter}`;
    try {
      const { svg } = await mermaid.render(id, source);
      if (!container.isConnected || !block.isConnected) return;
      block.innerHTML = svg;
      block.classList.remove('mermaid-error');
    } catch (error) {
      document.getElementById(`d${id}`)?.remove();
      if (!block.isConnected) return;
      block.classList.add('mermaid-error');
      showError(block, source, error);
    }
  }
}

/** Renders every Mermaid placeholder inside the container, serialised to avoid theme races. */
export function renderMermaidBlocks(container: HTMLElement, theme: 'light' | 'dark'): Promise<void> {
  const run = () => renderAll(container, theme);
  queue = queue.then(run, run);
  return queue;
}
