import { Image, Scroll, Text, View } from "nsh";
import { docImageUri } from "../stores/readerStore";

export function ImageReader() {
  return (
    <Scroll
      class="flex-1 bg-background"
      minimumZoomScale={1}
      maximumZoomScale={4}
      zoomable={true}
      centerContent={true}
      contentStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      {docImageUri() ? (
        <Image
          testID="image-viewer-img"
          src={docImageUri()!}
          style={{
            width: "100%",
            height: 560,
            objectFit: "contain",
          }}
        />
      ) : (
        <View class="py-12 items-center">
          <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
            正在加载图片…
          </Text>
        </View>
      )}
    </Scroll>
  );
}
