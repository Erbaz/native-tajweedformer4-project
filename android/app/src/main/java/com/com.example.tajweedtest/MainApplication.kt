package com.example.tajweedtest

import ai.quranlab.tajweedformer.TajweedClient
import android.content.Context
import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

object TajweedClientHolder {
    @Volatile
    private var client: TajweedClient? = null

    fun get(context: Context): TajweedClient =
        synchronized(this) {
            client ?: TajweedClient(context.applicationContext, BuildConfig.QURANLAB_KEY)
                .also { client = it }
        }
}

class MainApplication : Application(), ReactApplication {

    override val reactHost: ReactHost by lazy {
        getDefaultReactHost(
            context = applicationContext,
            packageList =
                PackageList(this).packages.apply {
                    add(TajweedRecognitionPackage())
                },
        )
    }

    override fun onCreate() {
        super.onCreate()
        loadReactNative(this)
    }
}
