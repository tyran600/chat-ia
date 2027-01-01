package fr.chatia.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.IBinder;

/** Garde l'appli éveillée, avec une notification discrète, tant qu'une réponse est en cours en arrière-plan. */
public class Veille extends Service {
    static final String DISCRET = "attente", REPONSES = "reponses";
    private static final int ID = 1;
    private static Veille active;
    private static boolean voulue;

    static void commencer(Context c) {
        voulue = true;
        try { c.startForegroundService(new Intent(c, Veille.class)); } catch (RuntimeException e) { voulue = false; /* Android refuse : la réponse finira peut-être au retour */ }
    }

    /** Arrêt sans risque : Android exige que le service se soit d'abord montré. */
    static void arreter() {
        voulue = false;
        if (active != null) active.stopSelf();
    }

    static void creerCanaux(Context c) {
        NotificationManager n = c.getSystemService(NotificationManager.class);
        n.createNotificationChannel(new NotificationChannel(DISCRET, "Réponse en cours", NotificationManager.IMPORTANCE_LOW));
        n.createNotificationChannel(new NotificationChannel(REPONSES, "Réponses des personnages", NotificationManager.IMPORTANCE_HIGH));
    }

    @Override
    public int onStartCommand(Intent i, int f, int id) {
        PendingIntent ouvrir = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        try {
            startForeground(ID, new Notification.Builder(this, DISCRET).setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle("Réponse en cours").setContentIntent(ouvrir).build());
        } catch (RuntimeException e) { stopSelf(); return START_NOT_STICKY; }
        active = this;
        if (!voulue) stopSelf();
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() { active = null; super.onDestroy(); }
    @Override public IBinder onBind(Intent i) { return null; }
}
