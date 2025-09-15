# Keep class names for React Native and Expo
-keep class com.facebook.react.** { *; }
-keep class com.facebook.react.uimanager.** { *; }
-keep class com.facebook.react.bridge.** { *; }
-keep class com.facebook.hermes.** { *; }
-dontwarn com.facebook.react.**

# Keep Expo modules
-keep class expo.modules.** { *; }
-dontwarn expo.modules.**

# React Navigation
-keep class com.swmansion.gesturehandler.** { *; }
-keep class com.swmansion.rnscreens.** { *; }
-keep class com.swmansion.reanimated.** { *; }
-dontwarn com.swmansion.**

# Keep OkHttp + Retrofit (used by many RN libs)
-keep class okhttp3.** { *; }
-dontwarn okhttp3.**
-keep class retrofit2.** { *; }
-dontwarn retrofit2.**

# Google Play Services / Firebase (if used)
-keep class com.google.firebase.** { *; }
-dontwarn com.google.firebase.**
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.android.gms.**

# Vector Icons
-keep class com.oblador.vectoricons.** { *; }
-dontwarn com.oblador.vectoricons.**

# React Native WebView
-keep class com.reactnativecommunity.webview.** { *; }
-dontwarn com.reactnativecommunity.webview.**

# React Native Maps
-keep class com.airbnb.android.react.maps.** { *; }
-dontwarn com.airbnb.android.react.maps.**

# Keep native methods
-keepclasseswithmembers class * {
    native <methods>;
}

# Keep annotations (important for RN + Expo modules)
-keepattributes *Annotation*

# Preserve JSON models (for libraries using Gson/Moshi)
-keepclassmembers class * {
    @com.google.gson.annotations.SerializedName <fields>;
}

# Avoid stripping React Native DevSupport (for debug builds)
-keep class com.facebook.react.devsupport.** { *; }
