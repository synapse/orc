import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Android-only keyboard height for sheets and modals. Modal dialogs draw in their own window,
 * and with edge-to-edge enabled the system does not resize them for the soft keyboard, so
 * footers like "Start run" or approval actions would otherwise sit underneath the keyboard.
 */
export function useAndroidKeyboardInset(active: boolean): number {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android' || !active) {
      setHeight(0);
      return;
    }
    if (Keyboard.isVisible()) setHeight(Keyboard.metrics()?.height ?? 0);
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      setHeight(event.endCoordinates.height);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [active]);

  return height;
}
