import { useBootstrap } from "./hooks/useBootstrap";
import { useEventStream } from "./hooks/useEventStream";
import { labelLayer } from "./scene/Label";
import { World } from "./scene/World";
import { useStore } from "./state/store";
import { BottomBar } from "./ui/BottomBar";
import { Hud } from "./ui/Hud";
import { SidePanel } from "./ui/SidePanel";
import { Toast } from "./ui/Toast";
import { TopBar } from "./ui/TopBar";

export function App() {
  useBootstrap();
  useEventStream();
  const error = useStore((s) => s.error);
  return (
    <div className="app">
      <div className="sky" />
      <World />
      <div className="label-layer" ref={labelLayer} />
      <TopBar />
      <Hud />
      <SidePanel />
      <BottomBar />
      <Toast />
      {error && <div className="banner-error">{error}</div>}
    </div>
  );
}
