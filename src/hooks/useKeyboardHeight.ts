import { useEffect, useState } from 'react';
import { Keyboard, Platform, type KeyboardEvent } from 'react-native';

/**
 * Track the active on-screen keyboard height while a modal/sheet is visible.
 * Resets to 0 when `active` is false so re-opening starts cleanly.
 */
export function useKeyboardHeight(active: boolean): number {
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    if (!active) {
      setKeyboardHeight(0);
      return;
    }

    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.visualViewport) return;
      const vv = window.visualViewport;
      const update = () => {
        const obscured = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
        // Ignore small browser chrome changes; only react to software keyboards.
        setKeyboardHeight(obscured >= 80 ? Math.round(obscured) : 0);
      };
      update();
      vv.addEventListener('resize', update);
      vv.addEventListener('scroll', update);
      return () => {
        vv.removeEventListener('resize', update);
        vv.removeEventListener('scroll', update);
      };
    }

    const onShow = (event: KeyboardEvent) => {
      const nextHeight = Math.max(0, Math.round(event.endCoordinates?.height ?? 0));
      setKeyboardHeight(nextHeight);
    };
    const onHide = () => {
      setKeyboardHeight(0);
    };

    const subs = Platform.OS === 'ios'
      ? [
        Keyboard.addListener('keyboardWillShow', onShow),
        Keyboard.addListener('keyboardDidShow', onShow),
        Keyboard.addListener('keyboardWillHide', onHide),
        Keyboard.addListener('keyboardDidHide', onHide),
      ]
      : [
        Keyboard.addListener('keyboardDidShow', onShow),
        Keyboard.addListener('keyboardDidHide', onHide),
      ];

    return () => {
      for (const sub of subs) sub.remove();
    };
  }, [active]);

  return keyboardHeight;
}
