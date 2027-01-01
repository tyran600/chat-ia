package fr.chatia.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** Suit l'installation d'une mise à jour : Android demande d'abord la confirmation de l'utilisateur. */
public class Installation extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        int statut = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (statut == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent question = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (question != null) c.startActivity(question.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } else if (statut != PackageInstaller.STATUS_SUCCESS) {
            MainActivity.signalerMaj(statut == PackageInstaller.STATUS_FAILURE_ABORTED ? "annule" : "erreur Android a refusé la mise à jour : " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }
}
