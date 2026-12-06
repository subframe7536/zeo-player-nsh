// 艺术家名链接：曲目行副标题、播放条副标题与全屏播放页共用的可点艺术家名——
// 点名字进「艺术家」详情，" / " 分隔符不可点。
import { signal, Text, View } from "nsh";
import { openArtist } from "../../store/nav";
import { alpha, fg, mutedFg } from "../theme";

export interface ArtistLinksProps {
  /** 拆好的艺术家名（空列表画 "Unknown Artist"）。 */
  artists: string[];
  size: number;
  /** 行高（默认与字号相同；曲目列表行用比字号高的行高，两行不挤）。 */
  lineHeight?: number;
  /** 文字色（默认 muted；全屏播放页用半透明白）。 */
  color?: string;
  /** 悬停色（默认前景色）。 */
  hoverColor?: string;
}

/** 艺术家链接行：单行、横排、`minWidth: 0`、超出裁剪；名字 muted、悬停提亮、
 * 按下进艺术家页。 */
export function ArtistLinks(props: ArtistLinksProps) {
  const lh = () => props.lineHeight ?? props.size;
  const normal = () => props.color ?? mutedFg();
  const hot = () => props.hoverColor ?? fg();
  return (
    <If
      when={props.artists.length > 0}
      else={<Text style={{ fontSize: props.size, lineHeight: lh(), color: normal() }}>Unknown Artist</Text>}
    >
      <View style={{ flexDirection: "row", alignItems: "center", minWidth: 0, overflow: "hidden" }}>
        <Each of={props.artists} key="index">
          {(name, index) => {
            const hov = signal(false);
            return (
              <>
                <If when={index() > 0}>
                  <Text
                    style={{
                      fontSize: props.size,
                      lineHeight: lh(),
                      color: alpha(normal(), 0.45),
                      flexShrink: 0,
                      marginHorizontal: 4,
                    }}
                  >
                    /
                  </Text>
                </If>
                <View
                  role="button"
                  accessibilityLabel={name()}
                  style={{ minWidth: 0, cursor: "pointer" }}
                  onMouseEnter={() => hov.set(true)}
                  onMouseLeave={() => hov.set(false)}
                  onPress={() => openArtist(name())}
                >
                  <Text style={{ numberOfLines: 1, fontSize: props.size, lineHeight: lh(), color: hov() ? hot() : normal() }}>
                    {name()}
                  </Text>
                </View>
              </>
            );
          }}
        </Each>
      </View>
    </If>
  );
}
