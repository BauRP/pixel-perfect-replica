cmake_minimum_required(VERSION 3.22)
project(soundworld_fermata_text_only_candidate LANGUAGES C CXX)
# This is a separate build tree, not the packaged runtime. Keep the existing
# Android bridge, pinned upstream source and normal options unchanged.
if(NOT ANDROID OR NOT ANDROID_ABI STREQUAL "arm64-v8a")
  message(FATAL_ERROR "Diagnostic candidate requires Android ARM64")
endif()
get_filename_component(MNN_SOURCE "${MNN_SOURCE}" ABSOLUTE)
add_subdirectory("${CMAKE_CURRENT_LIST_DIR}/../../native/android/fermata-mnn"
  "${CMAKE_CURRENT_BINARY_DIR}/runtime" EXCLUDE_FROM_ALL)
include("${CMAKE_CURRENT_LIST_DIR}/exclude-image.cmake")
soundworld_exclude_image_registration("${MNN_SOURCE}")
