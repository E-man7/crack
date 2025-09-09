# --- React Native core ---
-keep class com.facebook.react.** { *; }
-dontwarn com.facebook.react.**

# --- Reanimated & TurboModules ---
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# --- Supabase (Kotlin + dependencies) ---
-keep class io.supabase.** { *; }
-dontwarn io.supabase.**

# --- Kotlin & Coroutines ---
-keepclassmembers class kotlinx.coroutines.** { *; }
-dontwarn kotlinx.coroutines.**

# --- OkHttp / Retrofit (used under the hood by Supabase) ---
-keep class okhttp3.** { *; }
-dontwarn okhttp3.**

-keep class retrofit2.** { *; }
-dontwarn retrofit2.**

# --- JSON Serialization (used by Supabase) ---
-keep class kotlinx.serialization.** { *; }
-dontwarn kotlinx.serialization.**

# --- Prevent stripping of models/entities ---
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
}
