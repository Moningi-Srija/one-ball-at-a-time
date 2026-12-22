plugins {
  alias(libs.plugins.android.application)
}

android {
    namespace = "com.moningi.oneballatatime"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.moningi.oneballatatime"
        minSdk = 26
        targetSdk = 36
        versionCode = 11
        versionName = "1.10"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
      aidl = false
      buildConfig = false
      compose = false
      shaders = false
    }

    packaging {
      resources {
        excludes += "/META-INF/{AL2.0,LGPL2.1}"
      }
    }
}

kotlin {
    jvmToolchain(17)
}

dependencies {
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.activity)
  implementation(libs.androidx.webkit)
  testImplementation(libs.junit)
  testImplementation(libs.json)
}
