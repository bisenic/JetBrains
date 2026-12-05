import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FireButton } from './firebutton';
import { gestureConfig } from './fireGesture';

type Listener = (event: unknown) => void;

/** The few DOM members FireButton touches. */
function fakeElement() {
  const listeners: Record<string, Listener> = {};
  const classes = new Set<string>();
  return {
    listeners,
    classes,
    clientWidth: 148,
    addEventListener: (type: string, listener: Listener) => void (listeners[type] = listener),
    setPointerCapture: () => undefined,
    classList: {
      add: (...names: string[]) => names.forEach((name) => classes.add(name)),
      remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
      toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)),
    },
    style: { transform: '' },
  };
}

function rig(stack = true) {
  const sent: string[] = [];
  const zone = fakeElement();
  const button = fakeElement();
  const nub = fakeElement();
  const fire = new FireButton(
    zone as unknown as HTMLElement,
    button as unknown as HTMLElement,
    nub as unknown as HTMLElement,
    gestureConfig({ aimDeadZonePx: 18, aimDeadZonePct: 0.07, tapMs: 140 }, 390),
    {
      fireDown: () => sent.push('down'),
      aim: (angle) => sent.push(`aim ${Math.round((angle * 180) / Math.PI)}`),
      fireUp: (angle) => sent.push(angle === undefined ? 'up' : `up ${Math.round((angle * 180) / Math.PI)}`),
    },
    () => stack,
    () => Date.now(),
  );
  const pointer = (type: string, x: number, y: number, pointerId = 1): void =>
    zone.listeners[type]?.({ pointerId, clientX: x, clientY: y, preventDefault: () => undefined });
  return { sent, fire, zone, button, nub, pointer };
}

describe('FireButton', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });
  afterEach(() => vi.useRealTimers());

  it('tap sends fireDown and fireUp in the same handlers, and flashes the button', () => {
    const { sent, pointer, button } = rig();
    pointer('pointerdown', 100, 100);
    expect(sent).toEqual(['down']);
    vi.advanceTimersByTime(80);
    pointer('pointerup', 100, 100);
    expect(sent).toEqual(['down', 'up']); // no timer between the lift and the message
    expect(button.classes.has('shot')).toBe(true);
    vi.advanceTimersByTime(200);
    expect(button.classes.has('shot')).toBe(false);
    expect(button.classes.has('pressed')).toBe(false);
  });

  it('a touch anywhere in the zone works, and the drag is measured from where the thumb landed', () => {
    const { sent, pointer } = rig();
    pointer('pointerdown', 20, 300); // far from the round button
    vi.advanceTimersByTime(200);
    pointer('pointermove', 20, 240);
    vi.advanceTimersByTime(200);
    pointer('pointerup', 20, 240);
    expect(sent.slice(0, 2)).toEqual(['down', 'aim -90']);
    expect(sent.at(-1)).toBe('up -90');
    expect(new Set(sent.slice(1, -1))).toEqual(new Set(['aim -90'])); // keep-alives while the thumb was still
  });

  it('the nub follows the thumb at once and stops at the edge of its travel', () => {
    const { pointer, nub, button } = rig();
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 110, 100);
    expect(nub.style.transform).toContain('10px');
    expect(button.classes.has('aiming')).toBe(false);
    pointer('pointermove', 400, 100);
    expect(nub.style.transform).toContain(`${(148 / 2) * 0.55}px`);
    expect(button.classes.has('aiming')).toBe(true);
    pointer('pointerup', 400, 100);
    expect(nub.style.transform).toBe('translate(-50%, -50%)');
  });

  it('aim: sends a change at once, at most one per 25 ms, never loses the last angle, keeps alive when still', () => {
    const { sent, pointer } = rig();
    pointer('pointerdown', 100, 100);
    vi.advanceTimersByTime(200);
    pointer('pointermove', 160, 100);
    expect(sent).toEqual(['down', 'aim 0']);
    vi.advanceTimersByTime(10);
    pointer('pointermove', 100, 160);
    pointer('pointermove', 40, 100);
    expect(sent).toEqual(['down', 'aim 0']); // throttled
    vi.advanceTimersByTime(20);
    expect(sent).toEqual(['down', 'aim 0', 'aim 180']); // trailing: the newest angle
    sent.length = 0;
    vi.advanceTimersByTime(300); // thumb still
    expect(sent.length).toBeGreaterThanOrEqual(5);
    expect(new Set(sent)).toEqual(new Set(['aim 180']));
  });

  it('a second finger does nothing; the first one still releases', () => {
    const { sent, pointer } = rig();
    pointer('pointerdown', 100, 100, 1);
    pointer('pointerdown', 200, 200, 2);
    pointer('pointerup', 200, 200, 2);
    expect(sent).toEqual(['down']);
    pointer('pointerup', 100, 100, 1);
    expect(sent).toEqual(['down', 'up']);
  });

  it('a press the browser takes away never stays stuck: STACK silent, BURST sends fireUp', () => {
    const stack = rig(true);
    stack.pointer('pointerdown', 100, 100);
    stack.pointer('pointercancel', 100, 100);
    expect(stack.sent).toEqual(['down']);
    stack.pointer('pointerdown', 100, 100);
    expect(stack.sent).toEqual(['down', 'down']); // usable again

    const burst = rig(false);
    burst.pointer('pointerdown', 100, 100);
    burst.pointer('lostpointercapture', 100, 100);
    expect(burst.sent).toEqual(['down', 'up']);
    burst.fire.cancel();
    expect(burst.sent).toEqual(['down', 'up']);
  });

  it('stops sending aim after the release', () => {
    const { sent, pointer } = rig();
    pointer('pointerdown', 100, 100);
    vi.advanceTimersByTime(200);
    pointer('pointermove', 160, 100);
    vi.advanceTimersByTime(200);
    pointer('pointerup', 160, 100);
    const count = sent.length;
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(count);
  });
});
