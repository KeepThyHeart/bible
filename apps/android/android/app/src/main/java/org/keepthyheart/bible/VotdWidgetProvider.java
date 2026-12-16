package org.keepthyheart.bible;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
import java.util.Calendar;
import java.util.Locale;
import org.keepthyheart.bible.widget.VotdStore;

/** Verse-of-the-day home-screen widget. Store flavor only (the manifest entry lives in src/store). */
public class VotdWidgetProvider extends AppWidgetProvider {
  static final String PREFS = "kth_widget";
  static final String KEY_FEED = "votd_feed";
  static final String ACTION_MIDNIGHT = "org.keepthyheart.bible.widget.MIDNIGHT";

  @Override
  public void onUpdate(Context context, AppWidgetManager mgr, int[] ids) {
    for (int id : ids) mgr.updateAppWidget(id, build(context));
    scheduleMidnight(context);
  }

  @Override
  public void onReceive(Context context, Intent intent) {
    super.onReceive(context, intent);
    if (intent != null && (ACTION_MIDNIGHT.equals(intent.getAction()) || Intent.ACTION_DATE_CHANGED.equals(intent.getAction()))) {
      refreshAll(context);
    }
  }

  @Override
  public void onDisabled(Context context) {
    AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    if (am != null) am.cancel(midnightIntent(context));
  }

  static void refreshAll(Context context) {
    AppWidgetManager mgr = AppWidgetManager.getInstance(context);
    int[] ids = mgr.getAppWidgetIds(new ComponentName(context, VotdWidgetProvider.class));
    if (ids.length == 0) return;
    RemoteViews views = build(context);
    for (int id : ids) mgr.updateAppWidget(id, views);
    scheduleMidnight(context);
  }

  static String today() {
    Calendar c = Calendar.getInstance();
    return String.format(Locale.ROOT, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
  }

  static RemoteViews build(Context context) {
    SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    VotdStore.Entry e = VotdStore.pick(VotdStore.parse(sp.getString(KEY_FEED, "")), today());
    RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_votd);
    Intent open = new Intent(context, LauncherActivity.class);
    open.setAction(Intent.ACTION_MAIN);
    open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    if (e == null) {
      v.setTextViewText(R.id.votd_ref, context.getString(R.string.widget_empty_title));
      v.setTextViewText(R.id.votd_text, context.getString(R.string.widget_empty_body));
      v.setContentDescription(R.id.widget_root, context.getString(R.string.widget_empty_desc));
    } else {
      v.setTextViewText(R.id.votd_ref, e.ref);
      v.setTextViewText(R.id.votd_text, e.text);
      v.setContentDescription(R.id.widget_root, context.getString(R.string.widget_desc, e.ref, e.text));
      open.putExtra(IntentInParser.EXTRA_REF, e.ref);
    }
    PendingIntent pi = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    v.setOnClickPendingIntent(R.id.widget_root, pi);
    return v;
  }

  private static PendingIntent midnightIntent(Context context) {
    Intent i = new Intent(context, VotdWidgetProvider.class).setAction(ACTION_MIDNIGHT);
    return PendingIntent.getBroadcast(context, 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  /** Inexact alarm shortly after the next local midnight (no exact-alarm permission). */
  static void scheduleMidnight(Context context) {
    AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    if (am == null) return;
    Calendar c = Calendar.getInstance();
    c.add(Calendar.DAY_OF_YEAR, 1);
    c.set(Calendar.HOUR_OF_DAY, 0);
    c.set(Calendar.MINUTE, 0);
    c.set(Calendar.SECOND, 5);
    c.set(Calendar.MILLISECOND, 0);
    am.set(AlarmManager.RTC, c.getTimeInMillis(), midnightIntent(context));
  }
}
