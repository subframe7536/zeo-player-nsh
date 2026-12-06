// 启动参数（测试的隔离数据目录、静音）：入口第一个导入它——ES 模块按导入顺序
// 求值，界面状态模块（`src/store`）导入时就会读曲库与播放器，必须在这之后。
// 正式运行时 `host.params` 为空，什么都不做。
import { host } from "nsh";
import { Boot } from "zeo-native";

Boot.init(host.params as Parameters<typeof Boot.init>[0]);
