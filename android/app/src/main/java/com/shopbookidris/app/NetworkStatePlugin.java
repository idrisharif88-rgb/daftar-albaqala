package com.shopbookidris.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Is there a real network under the phone — Wi-Fi, mobile data, cable?
 *
 * navigator.onLine cannot tell: an always-on VPN stays «connected» in airplane
 * mode, so the page believed it was online and waited 20 s for an answer that
 * could not come. A VPN needs another network to carry it, so it is not counted.
 */
@CapacitorPlugin(name = "NetworkState")
public class NetworkStatePlugin extends Plugin {
    @PluginMethod
    public void get(PluginCall call) {
        boolean online = false;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            for (Network network : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(network);
                if (caps != null
                        && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) {
                    online = true;
                    break;
                }
            }
        } catch (RuntimeException e) {
            online = true; // cannot tell: let the request find out
        }
        call.resolve(new JSObject().put("online", online));
    }
}
