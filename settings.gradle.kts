pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "Fast Cash"
include(":app")

// Opt-in, isolated app module: normal production and offline staging builds never include it.
if (providers.gradleProperty("fastcashEnableLiveAuth").orNull == "true") {
    include(":staging-auth")
}
