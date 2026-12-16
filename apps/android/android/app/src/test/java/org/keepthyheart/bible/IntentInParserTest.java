package org.keepthyheart.bible;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class IntentInParserTest {
  @Test
  public void widgetRefWins() {
    IntentInParser.Pending p = IntentInParser.parse("android.intent.action.MAIN", null, null, " John 3:16 ");
    assertEquals("ref", p.kind);
    assertEquals("John 3:16", p.value);
  }

  @Test
  public void sharedTextIsTrimmedAndCapped() {
    IntentInParser.Pending p = IntentInParser.parse(IntentInParser.ACTION_SEND, "text/plain", "  love  ", null);
    assertEquals("text", p.kind);
    assertEquals("love", p.value);
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < 5000; i++) sb.append('x');
    assertEquals(IntentInParser.MAX_TEXT, IntentInParser.parse(IntentInParser.ACTION_SEND, "text/plain", sb.toString(), null).value.length());
  }

  @Test
  public void otherIntentsGiveNothing() {
    assertNull(IntentInParser.parse("android.intent.action.MAIN", null, null, null));
    assertNull(IntentInParser.parse(IntentInParser.ACTION_SEND, "image/png", "x", null));
    assertNull(IntentInParser.parse(IntentInParser.ACTION_SEND, "text/plain", "   ", null));
    assertNull(IntentInParser.parse(IntentInParser.ACTION_SEND, "text/plain", null, null));
  }
}
