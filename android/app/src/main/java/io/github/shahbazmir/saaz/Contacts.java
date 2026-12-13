package io.github.shahbazmir.saaz;

import android.content.Context;
import android.database.Cursor;
import android.provider.ContactsContract;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Finds contacts by name (several spellings allowed, e.g. "Ammi|Mummy|Mom"). Stays on the phone. */
final class Contacts {
    static String norm(String s) { return s == null ? "" : s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N} ]", " ").replaceAll("\\s+", " ").trim(); }

    // Same Indian local-number convention as waNum. Never match by a suffix alone.
    static String whatsappNumber(String raw) {
        if (raw == null || !raw.matches("[+0-9 ()-]+")) return "";
        String digits = raw.replaceAll("[^0-9]", "");
        if (!raw.trim().startsWith("+")) {
            if (digits.length() == 10) return "91" + digits;
            if (digits.length() == 11 && digits.startsWith("0")) return "91" + digits.substring(1);
        }
        return digits;
    }

    // Only use a name when every phone entry with that exact display name maps to this number.
    static String uniqueName(Context c, String phone) {
        String name = null;
        try (Cursor cur = c.getContentResolver().query(
                android.net.Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                        android.net.Uri.encode("+" + phone)),
                new String[]{ContactsContract.PhoneLookup.DISPLAY_NAME}, null, null, null)) {
            if (cur == null || !cur.moveToFirst()) return null;
            name = cur.getString(0);
            if (name == null || name.trim().isEmpty()) return null;
            while (cur.moveToNext()) if (!name.equals(cur.getString(0))) return null;
        } catch (Exception e) { return null; }
        try (Cursor cur = c.getContentResolver().query(Phone.CONTENT_URI,
                new String[]{Phone.NUMBER}, Phone.DISPLAY_NAME + " = ?", new String[]{name}, null)) {
            if (cur == null || !cur.moveToFirst()) return null;
            do {
                if (!phone.equals(whatsappNumber(cur.getString(0)))) return null;
            } while (cur.moveToNext());
            return name;
        } catch (Exception e) { return null; }
    }

    static int score(String name, String q) {
        if (name.equals(q)) return 100;
        if (name.startsWith(q + " ") || name.endsWith(" " + q)) return 85;
        for (String w : name.split(" ")) if (w.equals(q)) return 80;
        if (name.contains(q)) return 60;
        if (q.length() >= 3) for (String w : name.split(" ")) if (w.startsWith(q) || q.startsWith(w) && w.length() >= 3) return 45;
        // sounds-alike: same consonants (imran = imraan, akhtar = akhter)
        String qs = skel(q);
        if (qs.length() >= 2) for (String w : name.split(" ")) if (skel(w).equals(qs)) return 40;
        return 0;
    }

    static String skel(String w) {
        String x = w.replace("ph", "f").replace('w', 'v').replace('z', 'j').replace('q', 'k').replaceAll("[aeiouyh]", "");
        return x.replaceAll("(.)\\1+", "$1");
    }

    static int count(Context c) {
        try (Cursor cur = c.getContentResolver().query(ContactsContract.Contacts.CONTENT_URI, new String[]{ContactsContract.Contacts._ID}, null, null, null)) {
            return cur == null ? -1 : cur.getCount();
        } catch (Exception e) { return -1; }
    }

    static String find(Context c, String query) {
        JSONArray out = new JSONArray();
        List<String> qs = new ArrayList<>();
        for (String q : query.split("[|,/]")) { String n = norm(q); if (!n.isEmpty()) qs.add(n); }
        if (qs.isEmpty()) return out.toString();
        List<JSONObject> hits = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        try (Cursor cur = c.getContentResolver().query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER,
                        ContactsContract.CommonDataKinds.Phone.TYPE, ContactsContract.CommonDataKinds.Phone.STARRED,
                        ContactsContract.CommonDataKinds.Phone.TIMES_CONTACTED},
                null, null, null)) {
            if (cur == null) return out.toString();
            while (cur.moveToNext()) {
                String name = cur.getString(0), num = cur.getString(1);
                if (name == null || num == null) continue;
                String n = norm(name);
                int best = 0;
                for (String q : qs) best = Math.max(best, score(n, q));
                if (best == 0) continue;
                String digits = num.replaceAll("[^0-9+]", "");
                String key = name + "|" + (digits.length() > 10 ? digits.substring(digits.length() - 10) : digits);
                if (!seen.add(key)) continue;
                int s = best + (cur.getInt(3) == 1 ? 10 : 0) + Math.min(10, cur.getInt(4));
                hits.add(new JSONObject().put("name", name).put("number", digits)
                        .put("type", ContactsContract.CommonDataKinds.Phone.getTypeLabel(c.getResources(), cur.getInt(2), "").toString())
                        .put("score", s));
            }
        } catch (Exception ignored) {}
        hits.sort((a, b) -> b.optInt("score") - a.optInt("score"));
        for (int i = 0; i < Math.min(6, hits.size()); i++) out.put(hits.get(i));
        return out.toString();
    }

    /** WhatsApp voice/video call: uses the call entry WhatsApp adds to the contact. */
    static boolean whatsappCall(Context c, String number, boolean video) {
        String last10 = number.replaceAll("[^0-9]", "");
        if (last10.length() > 10) last10 = last10.substring(last10.length() - 10);
        String mime = video ? "vnd.android.cursor.item/vnd.com.whatsapp.video.call" : "vnd.android.cursor.item/vnd.com.whatsapp.voip.call";
        try (Cursor cur = c.getContentResolver().query(ContactsContract.Data.CONTENT_URI,
                new String[]{ContactsContract.Data._ID, ContactsContract.Data.DATA1},
                ContactsContract.Data.MIMETYPE + "=?", new String[]{mime}, null)) {
            if (cur == null) return false;
            while (cur.moveToNext()) {
                String d1 = cur.getString(1);
                if (d1 != null && d1.replaceAll("[^0-9]", "").endsWith(last10)) {
                    android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW)
                            .setDataAndType(android.net.Uri.parse("content://com.android.contacts/data/" + cur.getLong(0)), mime)
                            .setPackage("com.whatsapp")
                            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                    c.startActivity(i);
                    return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }
}
