import { useCallback, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

type Viewport = { top: number; height: number };

export function useScrollViewport() {
  const [viewport, setViewport] = useState<Viewport>({ top: 0, height: 0 });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    setViewport(current => current.height === height ? current : { ...current, height });
  }, []);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const top = Math.max(0, event.nativeEvent.contentOffset.y);
    const height = event.nativeEvent.layoutMeasurement.height;
    setViewport(current => current.top === top && current.height === height ? current : { top, height });
  }, []);
  return { viewport, scrollEvents: { onScroll, onLayout, scrollEventThrottle: 180 } };
}

export function InViewport({ viewport, children }: { viewport: Viewport; children: (visible: boolean) => ReactNode }) {
  const [layout, setLayout] = useState<{ y: number; height: number } | null>(null);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    setLayout(previous => previous?.y === y && previous?.height === height ? previous : { y, height });
  }, []);
  const visible = !!layout && viewport.height > 0 && layout.y < viewport.top + viewport.height && layout.y + layout.height > viewport.top;
  return <View collapsable={false} onLayout={onLayout}>{children(visible)}</View>;
}
