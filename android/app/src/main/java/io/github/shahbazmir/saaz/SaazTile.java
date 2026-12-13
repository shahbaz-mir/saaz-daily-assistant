package io.github.shahbazmir.saaz;

import android.content.ComponentName;
import android.content.Context;
import android.graphics.drawable.Icon;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** Quick Settings tile: one tap turns Saaz (and its mic) on or off. */
public class SaazTile extends TileService {
    static void refresh(Context c) {
        try { TileService.requestListeningState(c, new ComponentName(c, SaazTile.class)); } catch (Exception ignored) {}
    }
    @Override public void onStartListening() { update(); }
    @Override public void onClick() {
        if (Prefs.wakeOn(this)) WakeService.turnOff(this);
        else if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) WakeService.turnOn(this);
        update();
    }
    private void update() {
        Tile t = getQsTile(); if (t == null) return;
        boolean on = Prefs.wakeOn(this);
        t.setState(on ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        t.setLabel("Saaz");
        if (android.os.Build.VERSION.SDK_INT >= 29) t.setSubtitle(on ? "Listening" : "Mic off");
        t.setIcon(Icon.createWithResource(this, R.drawable.ic_saaz));
        t.updateTile();
    }
}
