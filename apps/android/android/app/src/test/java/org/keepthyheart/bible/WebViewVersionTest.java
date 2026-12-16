package org.keepthyheart.bible;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class WebViewVersionTest {
  @Test
  public void parsesTheMajor() {
    assertEquals(120, WebViewVersion.major("120.0.6099.144"));
    assertEquals(83, WebViewVersion.major("83"));
    assertEquals(-1, WebViewVersion.major(null));
    assertEquals(-1, WebViewVersion.major("beta"));
  }

  @Test
  public void tooOldBoundary() {
    assertTrue(WebViewVersion.tooOld(-1));
    assertTrue(WebViewVersion.tooOld(WebViewVersion.MIN_MAJOR - 1));
    assertFalse(WebViewVersion.tooOld(WebViewVersion.MIN_MAJOR));
  }
}
