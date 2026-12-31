import {
  effect,
  Image,
  PanResponder,
  Scroll,
  signal,
  Text,
  View,
  type Bounds,
} from "nsh";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  Pressable,
  SegmentedControl,
  SegmentedControlItem,
  Spinner,
} from "shadcn-nsh";
import { colors } from "shadcn-nsh/theme";
import { fetchFileBytes } from "../services/http";
import {
  getOfflineCacheDir,
  inspectPdfFile,
  isPdfEngineAvailable,
  loadOfflineDoc,
  renderPdfPage,
  renderPdfPageJpeg,
  saveOfflineDoc,
  searchPdfFile,
  selectPdfRange,
  type PdfBookmark,
  type PdfNormRect,
  type PdfSearchHit,
} from "../services/nativeBridge";
import { authSession } from "../stores/authStore";
import {
  currentDocPath,
  docJumpTarget,
  docSavedProgress,
  reportReadingProgress,
} from "../stores/readerStore";
import { parsePdfPageAnchor } from "../utils/progress";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconArrowRight,
  IconBookmark,
  IconSearch,
  IconSparkles,
} from "../ui/icons";
import type { SelectionTrigger } from "./MdReader";

export interface PdfNativeReaderProps {
  onSelection?: (sel: SelectionTrigger) => void;
  onAskPdfPage?: (pageNumber: number, jpegDataUrl: string) => void;
}

export function PdfNativeReader(props: PdfNativeReaderProps) {
  const status = signal<"loading" | "ready" | "error">("loading");
  const errorMsg = signal<string | null>(null);
  const localPdfPath = signal<string>("");
  const pageCount = signal<number>(0);
  const currentPage = signal<number>(1);
  const zoomPercent = signal<number>(100);
  const bookmarks = signal<PdfBookmark[]>([]);
  const bookmarksOpen = signal<boolean>(false);

  const pageImageUrl = signal<string>("");
  const pageRenderMs = signal<number>(0);
  const pageAspect = signal<number>(0.77);

  const searchQuery = signal<string>("");
  const searchHits = signal<PdfSearchHit[]>([]);
  const selectionRects = signal<PdfNormRect[]>([]);

  let canvasBounds: Bounds = {
    origin: { x: 0, y: 0 },
    size: { width: 640, height: 830 },
  };
  let dragStartNorm = { x: 0, y: 0 };

  const renderCurrentPage = (pdfPath: string, pageNum: number, zoom: number) => {
    const idx = Math.max(0, pageNum - 1);
    const targetWidth = Math.round(900 * (zoom / 100));
    const cacheDir = getOfflineCacheDir();
    const safeName = pdfPath.replace(/[^a-zA-Z0-9]/g, "_").slice(-32);
    const outPng = `${cacheDir}/pdf_pages/${safeName}_p${idx}_w${targetWidth}.png`;
    const rendered = renderPdfPage(pdfPath, idx, targetWidth, outPng);
    if (!rendered.ok) {
      errorMsg.set(rendered.error ?? "PDF 页面渲染失败");
      return;
    }
    pageImageUrl.set(rendered.file_url);
    pageRenderMs.set(rendered.render_ms);
    if (rendered.width > 0 && rendered.height > 0) {
      pageAspect.set(rendered.width / rendered.height);
    }
    selectionRects.set([]);
    reportReadingProgress({
      kind: "pdf",
      anchor: "pdf",
      index: pageNum,
      fraction: 0,
      total: Math.max(1, pageCount()),
    });
  };

  const loadPdfDocument = async (docPath: string) => {
    const session = authSession();
    if (!session) return;

    status.set("loading");
    errorMsg.set(null);
    pageImageUrl.set("");
    searchHits.set([]);
    selectionRects.set([]);

    if (!isPdfEngineAvailable()) {
      status.set("error");
      errorMsg.set(
        "本机未找到 PDFium 动态库（libpdfium），请将 libpdfium 放入 clients/nsh/vendor/pdfium 或设置 PDFIUM_LIB_PATH。",
      );
      return;
    }

    try {
      let filePath = "";
      try {
        const { bytes, etag } = await fetchFileBytes(
          session.serverUrl,
          session.token,
          docPath,
        );
        const saved = saveOfflineDoc(docPath, bytes, etag);
        if (!saved.ok || !saved.filePath) {
          throw new Error("无法将 PDF 写入本地缓存");
        }
        filePath = saved.filePath;
      } catch (networkErr) {
        const offline = loadOfflineDoc(docPath);
        if (offline.found && offline.filePath) {
          filePath = offline.filePath;
        } else {
          throw networkErr;
        }
      }

      const info = inspectPdfFile(filePath);
      if (!info.ok || info.page_count === 0) {
        status.set("error");
        errorMsg.set(info.error ?? "该 PDF 文件为空或已损坏（0 页）");
        return;
      }

      localPdfPath.set(filePath);
      pageCount.set(info.page_count);
      bookmarks.set(info.bookmarks);

      const jump = docJumpTarget();
      const jumpPage = jump
        ? parsePdfPageAnchor(jump.anchor, jump.assetKey)
        : null;
      const savedProg = docSavedProgress();
      const startPage = jumpPage
        ? Math.min(info.page_count, Math.max(1, jumpPage))
        : savedProg && savedProg.path === docPath && savedProg.kind === "pdf"
          ? Math.min(info.page_count, Math.max(1, savedProg.index))
          : 1;

      currentPage.set(startPage);
      status.set("ready");
      renderCurrentPage(filePath, startPage, zoomPercent());
    } catch (err) {
      status.set("error");
      errorMsg.set(err instanceof Error ? err.message : "加载 PDF 失败");
    }
  };

  effect(() => {
    const path = currentDocPath();
    if (path && path.toLowerCase().endsWith(".pdf")) {
      queueMicrotask(() => {
        if (currentDocPath() === path) {
          void loadPdfDocument(path);
        }
      });
    }
  });

  const goToPage = (nextPage: number) => {
    const total = pageCount();
    const pdfPath = localPdfPath();
    if (!pdfPath || total <= 0) return;
    const clamped = Math.min(total, Math.max(1, nextPage));
    currentPage.set(clamped);
    renderCurrentPage(pdfPath, clamped, zoomPercent());
  };

  let lastHandledPdfJumpSeq = 0;
  effect(() => {
    const jump = docJumpTarget();
    const total = pageCount();
    const pdfPath = localPdfPath();
    if (!jump || jump.seq === lastHandledPdfJumpSeq || !pdfPath || total <= 0) {
      return;
    }
    const targetPage = parsePdfPageAnchor(jump.anchor, jump.assetKey);
    if (!targetPage) return;
    lastHandledPdfJumpSeq = jump.seq;
    queueMicrotask(() => {
      goToPage(targetPage);
    });
  });

  const runSearch = () => {
    const pdfPath = localPdfPath();
    const q = searchQuery().trim();
    if (!pdfPath || !q) {
      searchHits.set([]);
      return;
    }
    const res = searchPdfFile(pdfPath, q, 80);
    if (res.ok) {
      searchHits.set(res.hits);
      if (res.hits.length > 0) {
        goToPage(res.hits[0]!.page);
      }
    }
  };

  const handleAskThisPage = () => {
    const pdfPath = localPdfPath();
    if (!pdfPath || !props.onAskPdfPage) return;
    const jpeg = renderPdfPageJpeg(pdfPath, currentPage() - 1, 960);
    if (jpeg.ok && jpeg.data_url) {
      props.onAskPdfPage(currentPage(), jpeg.data_url);
    }
  };

  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => {
      const w = Math.max(1, canvasBounds.size.width);
      const h = Math.max(1, canvasBounds.size.height);
      dragStartNorm = {
        x: Math.min(1, Math.max(0, e.locationX / w)),
        y: Math.min(1, Math.max(0, e.locationY / h)),
      };
    },
    onPanResponderRelease: (e) => {
      const pdfPath = localPdfPath();
      if (!pdfPath) return;
      const w = Math.max(1, canvasBounds.size.width);
      const h = Math.max(1, canvasBounds.size.height);
      const endX = Math.min(1, Math.max(0, e.locationX / w));
      const endY = Math.min(1, Math.max(0, e.locationY / h));
      if (
        Math.abs(endX - dragStartNorm.x) < 0.01 &&
        Math.abs(endY - dragStartNorm.y) < 0.01
      ) {
        selectionRects.set([]);
        return;
      }
      const res = selectPdfRange(
        pdfPath,
        currentPage() - 1,
        dragStartNorm.x,
        dragStartNorm.y,
        endX,
        endY,
      );
      if (res.ok && res.text) {
        selectionRects.set(res.rects);
        props.onSelection?.({
          blockAnchor: `page-${currentPage()}`,
          text: res.text,
          startOffset: res.start_offset,
          endOffset: res.end_offset,
          fullText: res.full_page_text,
        });
      }
    },
  });

  const currentPageHits = () =>
    searchHits().filter((h) => h.page === currentPage());

  return (
    <View testID="pdf-native-reader" class="flex-1 bg-background">
      {/* PDF Toolbar */}
      <View
        class="flex-row items-center justify-between bg-muted border-b border-border px-3 py-2"
        style={{ gap: 8, flexWrap: "wrap" }}
      >
        <View class="flex-row items-center" style={{ gap: 6, flexWrap: "wrap" }}>
          <Button
            testID="pdf-prev-page"
            variant="outline"
            size="sm"
            icon={IconArrowLeft}
            disabled={currentPage() <= 1}
            onPress={() => goToPage(currentPage() - 1)}
          >
            上一页
          </Button>
          <Badge testID="pdf-page-indicator" size="md" tone="neutral">
            {`${currentPage()} / ${pageCount()}`}
          </Badge>
          <Button
            testID="pdf-next-page"
            variant="outline"
            size="sm"
            icon={IconArrowRight}
            disabled={currentPage() >= pageCount()}
            onPress={() => goToPage(currentPage() + 1)}
          >
            下一页
          </Button>

          <SegmentedControl
            size="sm"
            value={String(zoomPercent())}
            onValueChange={(next) => {
              const z = Number(next);
              if (z === 100 || z === 150 || z === 200) {
                zoomPercent.set(z);
                if (localPdfPath()) {
                  renderCurrentPage(localPdfPath(), currentPage(), z);
                }
              }
            }}
          >
            <SegmentedControlItem value="100">100%</SegmentedControlItem>
            <SegmentedControlItem value="150">150%</SegmentedControlItem>
            <SegmentedControlItem value="200">200%</SegmentedControlItem>
          </SegmentedControl>
        </View>

        <View class="flex-row items-center" style={{ gap: 6, flexWrap: "wrap" }}>
          <Input
            testID="pdf-search-input"
            size="sm"
            value={searchQuery()}
            placeholder="搜 PDF 全文…"
            onValueChange={(v) => searchQuery.set(v)}
            onSubmit={runSearch}
            style={{ width: 150 }}
          />
          <Button
            testID="pdf-search-btn"
            variant="outline"
            size="sm"
            icon={IconSearch}
            onPress={runSearch}
          >
            {searchHits().length > 0 ? `命中 ${searchHits().length}` : "搜索"}
          </Button>

          {bookmarks().length > 0 ? (
            <Button
              testID="pdf-bookmarks-btn"
              variant={bookmarksOpen() ? "secondary" : "outline"}
              size="sm"
              icon={IconBookmark}
              onPress={() => bookmarksOpen.update((v) => !v)}
            >
              {`书签 (${bookmarks().length})`}
            </Button>
          ) : null}

          {authSession()?.features.ai &&
          !authSession()?.readOnly &&
          props.onAskPdfPage ? (
            <Button
              testID="pdf-ask-page"
              size="sm"
              icon={IconSparkles}
              onPress={handleAskThisPage}
            >
              问这一页
            </Button>
          ) : null}
        </View>
      </View>

      {bookmarksOpen() && bookmarks().length > 0 ? (
        <View class="bg-card border-b border-border px-4 py-2" style={{ gap: 4 }}>
          {bookmarks().slice(0, 12).map((bm) => (
            <Pressable
              onPress={() => {
                goToPage(bm.page);
                bookmarksOpen.set(false);
              }}
              class="py-1.5 px-2 rounded-md flex-row items-center justify-between"
            >
              <Text class="text-foreground" style={{ fontSize: 12 }}>
                {bm.title}
              </Text>
              <Badge size="sm" tone="neutral">
                {`P.${bm.page}`}
              </Badge>
            </Pressable>
          ))}
        </View>
      ) : null}

      {status() === "loading" ? (
        <View
          class="flex-1 items-center justify-center p-8"
          style={{ gap: 10 }}
        >
          <Spinner tint={colors.primary} />
          <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
            正在使用 PDFium 原生引擎加载 PDF…
          </Text>
        </View>
      ) : status() === "error" ? (
        <View
          testID="pdf-error"
          class="flex-1 items-center justify-center p-8"
        >
          <View style={{ width: "100%", maxWidth: 460 }}>
            <Alert variant="destructive" icon={IconAlertCircle}>
              <AlertDescription>{errorMsg() ?? "PDF 加载失败"}</AlertDescription>
            </Alert>
          </View>
        </View>
      ) : (
        <Scroll
          class="flex-1"
          contentStyle={{
            padding: 20,
            alignItems: "center",
            gap: 10,
          }}
        >
          <View
            testID="pdf-page-canvas"
            {...pan.panHandlers}
            onLayout={(e) => {
              canvasBounds = e.bounds;
            }}
            class="bg-card border border-border rounded-lg overflow-hidden"
            style={{
              width: Math.round(640 * (zoomPercent() / 100)),
              maxWidth: "100%",
              aspectRatio: pageAspect(),
              position: "relative",
            }}
          >
            {pageImageUrl() ? (
              <Image
                src={pageImageUrl()}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                }}
              />
            ) : null}

            {currentPageHits().map((hit) => (
              <View
                style={{
                  position: "absolute",
                  left: `${hit.left * 100}%`,
                  top: `${hit.top * 100}%`,
                  width: `${hit.width * 100}%`,
                  height: `${hit.height * 100}%`,
                  backgroundColor: "rgba(250, 204, 21, 0.38)",
                }}
              />
            ))}

            {selectionRects().map((rect) => (
              <View
                style={{
                  position: "absolute",
                  left: `${rect.left * 100}%`,
                  top: `${rect.top * 100}%`,
                  width: `${rect.width * 100}%`,
                  height: `${rect.height * 100}%`,
                  backgroundColor: "rgba(44, 82, 130, 0.28)",
                }}
              />
            ))}
          </View>

          <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
            {`PDFium 纯原生渲染 · 耗时 ${pageRenderMs()} ms · 拖动页面可划词高亮或问 AI`}
          </Text>
        </Scroll>
      )}
    </View>
  );
}
