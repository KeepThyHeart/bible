package org.keepthyheart.bible.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class VotdStoreTest {
  private static VotdStore.Entry e(String d, String r) {
    return new VotdStore.Entry(d, r, "text " + r, "KJV");
  }

  @Test
  public void picksTheExactDay() {
    List<VotdStore.Entry> l = VotdStore.normalize(List.of(e("2026-12-17", "B"), e("2026-12-16", "A"), e("2026-12-18", "C")));
    assertEquals("B", VotdStore.pick(l, "2026-12-17").ref);
  }

  @Test
  public void fallsBackToTheLastEarlierDay() {
    List<VotdStore.Entry> l = List.of(e("2026-12-16", "A"), e("2026-12-17", "B"));
    assertEquals("B", VotdStore.pick(l, "2026-12-25").ref);
  }

  @Test
  public void futureOnlyOrEmptyGivesNull() {
    assertNull(VotdStore.pick(List.of(e("2026-12-20", "A")), "2026-12-16"));
    assertNull(VotdStore.pick(new ArrayList<>(), "2026-12-16"));
  }

  @Test
  public void roundTripsWithAwkwardText() {
    VotdStore.Entry in = new VotdStore.Entry("2026-12-16", "John 3:16", "For God so loved\nthe world, \"x\" กข 😀", "KJV");
    List<VotdStore.Entry> out = VotdStore.parse(VotdStore.serialize(List.of(in)));
    assertEquals(1, out.size());
    assertEquals(in.text, out.get(0).text);
    assertEquals("John 3:16", out.get(0).ref);
    assertEquals("KJV", out.get(0).module);
  }

  @Test
  public void capsTextAt400() {
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < 500; i++) sb.append('a');
    assertTrue(new VotdStore.Entry("2026-12-16", "R", sb.toString(), "M").text.length() <= VotdStore.MAX_TEXT);
  }

  @Test
  public void dropsBadDatesAndGarbage() {
    assertEquals(0, VotdStore.parse(null).size());
    assertEquals(0, VotdStore.parse("junk").size());
    assertEquals(0, VotdStore.normalize(List.of(e("tomorrow", "A"))).size());
  }

  @Test
  public void capsEntryCount() {
    List<VotdStore.Entry> l = new ArrayList<>();
    for (int i = 0; i < 100; i++) l.add(e(String.format("2027-%02d-%02d", 1 + i / 28, 1 + i % 28), "R" + i));
    assertTrue(VotdStore.normalize(l).size() <= VotdStore.MAX_ENTRIES);
  }
}
