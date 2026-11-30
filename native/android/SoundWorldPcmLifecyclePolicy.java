package kz.soundworld.ar;

/** Pure state gate for genuine, foreground-only PCM audio.
 * Prevents streaming to a service which has been created but not started,
 * paused, stopped, or is still tearing down its previous AudioTrack. */
public final class SoundWorldPcmLifecyclePolicy {
  private SoundWorldPcmLifecyclePolicy() {}
  /** A duplicate START must preserve an already-running AudioTrack and queue. */
  public static boolean ignoreDuplicateStart(boolean foregroundReady, boolean paused) {
    return foregroundReady && !paused;
  }
  /** Do not publish a fresh session while the previous writer owns AudioTrack. */
  public static boolean canStartFresh(boolean writerActive) {
    return !writerActive;
  }
  public static boolean canAccept(boolean foregroundReady, boolean paused,
      boolean running, boolean writerActive) {
    return foregroundReady && !paused && (running || !writerActive);
  }
  /** Never prepare an Android AudioTrack after pause, STOP or focus loss. */
  public static boolean mayPrepareOutput(boolean foregroundReady, boolean paused, boolean running) {
    return foregroundReady && !paused && running;
  }
  /** A stale packet is invalid even if the new audio service is running. */
  public static boolean matchesSession(int activeSession, int requestedSession) {
    return activeSession > 0 && requestedSession == activeSession;
  }
  /** A full active queue means WAIT, never silently drop or duplicate PCM. */
  public static boolean canRetryFullQueue(boolean foregroundReady, boolean paused,
      boolean running, boolean queueFull) {
    return foregroundReady && !paused && running && queueFull;
  }
  /** Never move a private session onto public outputs, including simultaneous
   * routing on API 36+. An unknown route alone does not imply a loudspeaker. */
  public static boolean mustStopForOutputRoute(boolean hadPrivate,boolean hasPrivate,boolean hasPublic){
    return hasPublic&&(hadPrivate||hasPrivate);
  }
  /** Real PCM starvation is bounded without making up samples or music. */
  public static boolean idleExpired(long lastRealPcmMs, long nowMs, long limitMs) {
    return lastRealPcmMs > 0 && nowMs >= lastRealPcmMs && limitMs > 0 &&
      nowMs - lastRealPcmMs >= limitMs;
  }
}
