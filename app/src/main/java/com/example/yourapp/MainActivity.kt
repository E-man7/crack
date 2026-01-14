import android.net.Uri
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {

    // Replace permission request with photo picker
    private val pickMedia = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) {
            // Handle the selected photo/video
            handleSelectedMedia(uri)
        }
    }

    private val pickMultipleMedia = registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { uris: List<Uri> ->
        if (uris.isNotEmpty()) {
            // Handle selected photos/videos
            handleSelectedMediaList(uris)
        }
    }

    private fun selectMedia() {
















}    }        // Your media handling logic for multiple items here    private fun handleSelectedMediaList(uris: List<Uri>) {    }        // Your media handling logic here    private fun handleSelectedMedia(uri: Uri) {    }        pickMultipleMedia.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))    private fun selectMultipleMedia() {    }        pickMedia.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))        // Launch photo picker instead of requesting permissions}