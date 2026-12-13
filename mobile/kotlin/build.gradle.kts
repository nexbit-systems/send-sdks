// Nexbit Send for Android and the JVM (com.getnexbit:send). Plain Kotlin/JVM:
// Android apps depend on the jar like any other library (minSdk 26 for
// java.time), and Kotlin or Java servers use it as is.
plugins {
    kotlin("jvm") version "2.1.0"
    `java-library`
    `maven-publish`
}

group = "com.getnexbit"
version = "0.1.0"

repositories { mavenCentral() }

dependencies {
    api("com.squareup.okhttp3:okhttp:4.12.0")
    api("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    testImplementation(kotlin("test"))
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
}

// Java 11 bytecode: Android (D8) and every supported JVM read it.
kotlin {
    explicitApi()
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_11) }
}

java {
    sourceCompatibility = JavaVersion.VERSION_11
    targetCompatibility = JavaVersion.VERSION_11
    withSourcesJar()
    withJavadocJar()
}

tasks.test { useJUnitPlatform() }

publishing {
    publications {
        create<MavenPublication>("maven") {
            from(components["java"])
            artifactId = "send"
            pom {
                name.set("Nexbit Send")
                description.set("Nexbit Send email API client for Android and the JVM, with client tokens for apps.")
                url.set("https://send.getnexbit.com/docs/mobile/android")
                licenses { license { name.set("MIT"); url.set("https://opensource.org/licenses/MIT") } }
                developers { developer { id.set("nexbit"); name.set("Nexbit Systems Limited"); email.set("hello@getnexbit.com") } }
                scm { url.set("https://send.getnexbit.com/docs/mobile/android") }
            }
        }
    }
    // Local staging repository for the Maven Central bundle (signed and zipped by the owner's release script).
    repositories { maven { name = "staging"; url = uri(layout.buildDirectory.dir("staging")) } }
}
