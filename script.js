const $ = (id) => document.getElementById(id);
const fileInput = $("files");
const nameInput = $("name");
const createButton = $("create");
const downloadButton = $("download");
const removeAllButton = $("remove-all");
const progressBar = $("progress");
const statusText = $("status");
const gallery = $("gallery");

let images = []; // { file, url, item }
let pdfBlob = null;
let busy = false;

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function updateButtons() {
    createButton.disabled = busy || nameInput.value.trim() === "";
    downloadButton.disabled = !pdfBlob;
    removeAllButton.disabled = busy || images.length === 0;
    gallery.inert = busy;
}

// Redraws the page after the images change
function refresh() {
    pdfBlob = null; // an older PDF is now out of date
    gallery.replaceChildren(...images.map((image) => image.item));
    statusText.textContent = images.length
        ? `${plural(images.length, "image")} uploaded.`
        : "No uploaded images yet.";
    updateButtons();
}

function createImage(file) {
    const image = { file, url: URL.createObjectURL(file) };
    image.item = $("entry").content.firstElementChild.cloneNode(true);
    image.item.querySelector("img").src = image.url;
    image.item.querySelector("small").textContent = file.name;

    const removeButton = image.item.querySelector("button");
    removeButton.ariaLabel = `Remove ${file.name}`;
    removeButton.onclick = () => removeImages([image]);
    return image;
}

function removeImages(removed) {
    removed.forEach((image) => URL.revokeObjectURL(image.url));
    images = images.filter((image) => !removed.includes(image));
    refresh();
}

fileInput.addEventListener("change", () => {
    if (!busy) {
        const added = [...fileInput.files].filter((file) => file.type.startsWith("image/"));
        images.push(...added.map(createImage));
        // Number order: 1, 2, 10
        images.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
        refresh();
    }
    fileInput.value = ""; // lets the same file be chosen again
});

removeAllButton.addEventListener("click", () => {
    nameInput.value = "";
    removeImages(images);
});

nameInput.addEventListener("input", updateButtons);

// Phone photos often store their rotation as a note inside the JPEG.
// Returns that note: 1 means upright.
function jpegOrientation(bytes) {
    const view = new DataView(bytes.buffer);
    let at = 2;

    while (at + 4 <= view.byteLength) {
        const marker = view.getUint16(at);
        const length = view.getUint16(at + 2);

        if (marker === 0xffe1 && view.getUint32(at + 4) === 0x45786966) {
            const start = at + 10;
            const little = view.getUint16(start) === 0x4949;
            const list = start + view.getUint32(start + 4, little);
            const total = view.getUint16(list, little);

            for (let i = 0; i < total; i++) {
                const entry = list + 2 + i * 12;
                if (view.getUint16(entry, little) === 0x0112) {
                    return view.getUint16(entry + 8, little);
                }
            }
        }

        if (marker === 0xffda) break; // picture data starts here
        at += 2 + length;
    }

    return 1;
}

// For formats a PDF can't hold (such as WebP): same pixels, saved as PNG
async function convertToPng(file) {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The image is too large to convert.");
    return blob.arrayBuffer();
}

async function addPage(pdf, file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let picture;
    let rotation = 0;

    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    const turns = { 1: 0, 3: 180, 6: 90, 8: 270 };
    const orientation = isJpeg ? jpegOrientation(bytes) : 1;

    if (isJpeg && orientation in turns) {
        picture = await pdf.embedJpg(bytes); // original file, untouched
        rotation = turns[orientation];
    } else if (isPng) {
        picture = await pdf.embedPng(bytes);
    } else {
        picture = await pdf.embedPng(await convertToPng(file));
    }

    // PDF readers limit page size, so very long images get a smaller page.
    // The image keeps all of its pixels either way.
    const scale = Math.min(1, 14400 / Math.max(picture.width, picture.height));
    const width = picture.width * scale;
    const height = picture.height * scale;

    const page = pdf.addPage([width, height]);
    page.drawImage(picture, { x: 0, y: 0, width, height });
    page.setRotation(PDFLib.degrees(rotation));
}

createButton.addEventListener("click", async () => {
    if (images.length === 0) {
        statusText.textContent = "Upload at least one image first.";
        return;
    }

    busy = true;
    pdfBlob = null;
    updateButtons();
    progressBar.max = images.length;
    progressBar.value = 0;
    progressBar.hidden = false;

    try {
        if (!window.PDFLib) throw new Error("Check your internet connection and refresh.");
        const pdf = await PDFLib.PDFDocument.create();

        for (const [index, { file }] of images.entries()) {
            statusText.textContent = `Adding page ${index + 1} of ${images.length}: ${file.name}`;
            await addPage(pdf, file);
            progressBar.value = index + 1;
        }

        pdfBlob = new Blob([await pdf.save()], { type: "application/pdf" });
        statusText.textContent = `The PDF was created with ${plural(images.length, "page")}.`;
    } catch (error) {
        statusText.textContent += ` Couldn't create the PDF. ${error.message}`;
    }

    busy = false;
    progressBar.hidden = true;
    updateButtons();
});

downloadButton.addEventListener("click", () => {
    // Swap out characters that file names can't contain
    const name = nameInput.value.trim().replace(/[\\/:*?"<>|]/g, "-").replace(/\.pdf$/i, "");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(pdfBlob);
    link.download = `${name || "images"}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
});

updateButtons();
