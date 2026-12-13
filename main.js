const defaultBounds = {
    south: 49.9904,
    west: 36.2252,
    north: 49.9960,
    east: 36.2372
};
const defaultPlaceAppearance = {
    markerColor: "#c4583e",
    activeMode: "invert",
    activeColor: "#263b45",
    activeScale: 1.17
};
let mapBounds = defaultBounds;
let squareBounds = L.latLngBounds(
    [mapBounds.south, mapBounds.west],
    [mapBounds.north, mapBounds.east]
);
let squareCenter = squareBounds.getCenter();
let mapViewportBounds = squareBounds.pad(0.05);
const mapSelectionBounds = L.latLngBounds([-85.05112878, -180], [85.05112878, 180]);
let mapFitZoom = 16;
const dataUrl = new URL("api/data", document.baseURI);
const placesUrl = new URL("places.json", document.baseURI);
const staticDataKey = "maidan-map-app-data";
let isStaticHosting = false;
let places = [];
const markerRecords = [];
let activePlaceId = null;
let editingPlaceId = null;
let isPickingLocation = false;
let isPickingBounds = false;
let firstBoundsCorner = null;
let boundsPreviewLayer = null;
let imageRequestId = 0;

const map = L.map("map", {
    center: squareCenter,
    zoom: 16,
    minZoom: 2,
    maxZoom: 22,
    maxBounds: mapViewportBounds,
    maxBoundsViscosity: 1,
    zoomSnap: 0.1,
    zoomControl: false,
    scrollWheelZoom: true
});

L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    minZoom: 2,
    maxZoom: 19
}).addTo(map);
L.control.zoom({ position: "bottomright" }).addTo(map);
map.on("resize", function () {
    updateMapZoomLimits(squareBounds);
});

const mapPage = document.getElementById("map-page");
const aboutPage = document.getElementById("about-page");
const navLinks = document.querySelectorAll(".nav-link[data-page]");
const placeCard = document.getElementById("place-card");
const previousPlaceButton = document.getElementById("previous-place");
const nextPlaceButton = document.getElementById("next-place");
const placeImage = document.getElementById("place-image");
const imagePlaceholder = document.getElementById("image-placeholder");
const mapDataStatus = document.getElementById("map-data-status");
const editorDialog = document.getElementById("point-editor");
const editorForm = document.getElementById("point-form");
const editorTitle = document.getElementById("editor-title");
const editorSubmit = document.getElementById("editor-submit");
const editorStatus = document.getElementById("editor-status");
const coordinateValue = document.getElementById("coordinate-value");
const pickModeHint = document.getElementById("pick-mode-hint");
const pickHintMessage = document.getElementById("pick-hint-message");
const customPlaceList = document.getElementById("custom-place-list");
const boundsForm = document.getElementById("bounds-form");
const boundsStatus = document.getElementById("bounds-status");
const zoomRangeStatus = document.getElementById("zoom-range-status");

function setEditorStatus(message, isError) {
    editorStatus.textContent = message;
    editorStatus.classList.toggle("error", isError);
}

function isValidBounds(bounds) {
    return bounds &&
        Number.isFinite(bounds.south) &&
        Number.isFinite(bounds.west) &&
        Number.isFinite(bounds.north) &&
        Number.isFinite(bounds.east) &&
        -90 <= bounds.south && bounds.south < bounds.north && bounds.north <= 90 &&
        -180 <= bounds.west && bounds.west < bounds.east && bounds.east <= 180;
}

function isValidPlaceAppearance(place) {
    return (place.markerColor === undefined || /^#[0-9a-f]{6}$/i.test(place.markerColor)) &&
        (place.activeMode === undefined || place.activeMode === "invert" || place.activeMode === "custom") &&
        (place.activeColor === undefined || /^#[0-9a-f]{6}$/i.test(place.activeColor)) &&
        (place.activeScale === undefined || (
            Number.isFinite(place.activeScale) &&
            1 <= place.activeScale && place.activeScale <= 3
        ));
}

function isValidAppData(value) {
    return value &&
        isValidBounds(value.mapBounds) &&
        isValidPlacesList(value.places, L.latLngBounds(
            [value.mapBounds.south, value.mapBounds.west],
            [value.mapBounds.north, value.mapBounds.east]
        ));
}

function invertHexColor(color) {
    const channels = color.slice(1).match(/.{2}/g);
    return "#" + channels.map(function (channel) {
        return (255 - parseInt(channel, 16)).toString(16).padStart(2, "0");
    }).join("");
}

function getPlaceAppearance(place) {
    return {
        markerColor: place.markerColor === undefined ? defaultPlaceAppearance.markerColor : place.markerColor,
        activeMode: place.activeMode === undefined ? defaultPlaceAppearance.activeMode : place.activeMode,
        activeColor: place.activeColor === undefined ? defaultPlaceAppearance.activeColor : place.activeColor,
        activeScale: place.activeScale === undefined ? defaultPlaceAppearance.activeScale : place.activeScale
    };
}

function setPlaceMarkerColors(place, marker) {
    const markerElement = marker.getElement();
    if (!markerElement) {
        return;
    }

    const markerShape = markerElement.querySelector(".historic-marker");
    if (!markerShape) {
        return;
    }
    const appearance = getPlaceAppearance(place);
    markerShape.style.setProperty("--marker-color", appearance.markerColor);
    markerShape.style.setProperty(
        "--marker-active-color",
        appearance.activeMode === "invert" ? invertHexColor(appearance.markerColor) : appearance.activeColor
    );
    markerShape.style.setProperty("--marker-active-scale", appearance.activeScale);
}

function setBoundsStatus(message, isError) {
    boundsStatus.textContent = message;
    boundsStatus.classList.toggle("error", isError);
}

function updateMapZoomLimits(bounds) {
    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) {
        return;
    }

    const fitZoom = getBoundsFitZoom(
        bounds,
        L.point(Math.max(1, size.x - 48), Math.max(1, size.y - 48))
    );
    const zoomStep = map.options.zoomSnap || 1;
    const minZoom = Math.max(2, Number((
        Math.floor(getBoundsFitZoom(mapViewportBounds, size) / zoomStep + 1e-9) * zoomStep
    ).toFixed(2)));
    const maxZoom = Math.min(22, Math.max(minZoom + 6, Math.ceil(fitZoom) + 6));

    map.setMinZoom(minZoom);
    map.setMaxZoom(maxZoom);
    const snappedFitZoom = Number((
        Math.floor(fitZoom / zoomStep + 1e-9) * zoomStep
    ).toFixed(2));
    mapFitZoom = Math.max(minZoom, Math.min(maxZoom, snappedFitZoom));
    map.setZoom(Math.max(minZoom, Math.min(maxZoom, map.getZoom())));
    zoomRangeStatus.textContent = "Діапазон зуму для цієї області: " + minZoom + "–" + maxZoom + ".";
}

function getBoundsFitZoom(bounds, viewportSize) {
    const northWest = map.project(bounds.getNorthWest(), 0);
    const southEast = map.project(bounds.getSouthEast(), 0);
    const boundsWidth = Math.abs(southEast.x - northWest.x);
    const boundsHeight = Math.abs(southEast.y - northWest.y);
    const scale = Math.min(viewportSize.x / boundsWidth, viewportSize.y / boundsHeight);

    return map.getScaleZoom(scale, 0);
}

function applyMapBounds(bounds, resetView) {
    mapBounds = bounds;
    squareBounds = L.latLngBounds(
        [bounds.south, bounds.west],
        [bounds.north, bounds.east]
    );
    squareCenter = squareBounds.getCenter();
    mapViewportBounds = squareBounds.pad(0.05);
    map.setMaxBounds(isPickingBounds ? mapSelectionBounds : mapViewportBounds);
    updateMapZoomLimits(squareBounds);
    document.getElementById("editor-latitude").min = bounds.south;
    document.getElementById("editor-latitude").max = bounds.north;
    document.getElementById("editor-longitude").min = bounds.west;
    document.getElementById("editor-longitude").max = bounds.east;

    if (resetView) {
        map.setView(squareCenter, mapFitZoom);
    }
}

function populateBoundsForm() {
    document.getElementById("bounds-south").value = mapBounds.south;
    document.getElementById("bounds-west").value = mapBounds.west;
    document.getElementById("bounds-north").value = mapBounds.north;
    document.getElementById("bounds-east").value = mapBounds.east;
}

function createAppData(nextPlaces, nextBounds) {
    return {
        places: nextPlaces,
        mapBounds: nextBounds
    };
}

async function loadAppData() {
    const response = await fetch(dataUrl, { cache: "no-store" });
    let savedData;

    if (response.status === 404) {
        isStaticHosting = true;
        const localData = localStorage.getItem(staticDataKey);
        if (localData) {
            savedData = JSON.parse(localData);
        } else {
            const placesResponse = await fetch(placesUrl, { cache: "no-store" });
            if (!placesResponse.ok) {
                throw new Error("Не вдалося завантажити places.json: HTTP " + placesResponse.status + ".");
            }
            savedData = await placesResponse.json();
        }
        document.getElementById("static-hosting-note").hidden = false;
        document.getElementById("download-app-data").hidden = false;
    } else if (!response.ok) {
        throw new Error("Сервер повернув HTTP " + response.status + " для places.json.");
    } else {
        savedData = await response.json();
    }

    if (!isValidAppData(savedData)) {
        throw new Error("У places.json неправильний формат даних.");
    }

    applyMapBounds(savedData.mapBounds, true);
    places = savedData.places;
    places.forEach(addPlaceMarker);
    renderPlacesList();
    updatePlaceNavigation();
    populateBoundsForm();
}

function isValidPlace(place, bounds) {
    return place &&
        typeof place.id === "string" &&
        typeof place.number === "string" &&
        typeof place.title === "string" &&
        typeof place.category === "string" &&
        typeof place.location === "string" &&
        typeof place.description === "string" &&
        typeof place.image === "string" &&
        isValidPlaceAppearance(place) &&
        Array.isArray(place.coordinates) &&
        place.coordinates.length === 2 &&
        Number.isFinite(place.coordinates[0]) &&
        Number.isFinite(place.coordinates[1]) &&
        bounds.contains(place.coordinates);
}

function isValidPlacesList(value, bounds) {
    if (!Array.isArray(value) || !value.every(function (place) {
        return isValidPlace(place, bounds);
    })) {
        return false;
    }

    const ids = new Set(value.map(function (place) { return place.id; }));
    const numbers = new Set(value.map(function (place) { return place.number; }));
    return ids.size === value.length && numbers.size === value.length;
}

function setPage(pageName) {
    const showMap = pageName !== "about";
    mapPage.hidden = !showMap;
    aboutPage.hidden = showMap;
    document.body.classList.toggle("about-open", !showMap);

    navLinks.forEach(function (link) {
        const isCurrent = link.dataset.page === (showMap ? "map" : "about");
        link.classList.toggle("active", isCurrent);
        if (isCurrent) {
            link.setAttribute("aria-current", "page");
        } else {
            link.removeAttribute("aria-current");
        }
    });

    if (showMap) {
        window.requestAnimationFrame(function () {
            map.invalidateSize();
            updateMapZoomLimits(squareBounds);
        });
    } else {
        window.scrollTo(0, 0);
    }
}

function syncPageFromHash() {
    setPage(window.location.hash === "#about" ? "about" : "map");
}

function renderPlaceImage(place) {
    const requestId = ++imageRequestId;
    placeImage.hidden = true;
    imagePlaceholder.hidden = false;
    placeImage.onload = null;
    placeImage.onerror = null;

    if (!place.image) {
        placeImage.removeAttribute("src");
        return;
    }

    let imageUrl;
    try {
        imageUrl = new URL(place.image, window.location.href);
    } catch (error) {
        console.error("Invalid image path for map point.", error);
        return;
    }

    if (imageUrl.protocol !== "http:" && imageUrl.protocol !== "https:") {
        return;
    }

    placeImage.onload = function () {
        if (requestId === imageRequestId) {
            placeImage.hidden = false;
            imagePlaceholder.hidden = true;
        }
    };
    placeImage.onerror = function () {
        if (requestId === imageRequestId) {
            placeImage.hidden = true;
            imagePlaceholder.hidden = false;
        }
    };
    placeImage.src = imageUrl.href;
}

function selectPlace(place, selectedMarker) {
    document.getElementById("place-title").textContent = place.title;
    document.getElementById("place-description").textContent = place.description;
    document.getElementById("place-number").textContent = place.number;
    document.getElementById("place-category").textContent = place.category;
    document.getElementById("place-location").textContent = place.location;
    renderPlaceImage(place);

    markerRecords.forEach(function (record) {
        record.marker.getElement().querySelector(".historic-marker").classList.remove("selected");
    });
    selectedMarker.getElement().querySelector(".historic-marker").classList.add("selected");
    activePlaceId = place.id;
    placeCard.hidden = false;
    updatePlaceNavigation();
}

function updatePlaceNavigation() {
    const currentIndex = places.findIndex(function (place) {
        return place.id === activePlaceId;
    });
    previousPlaceButton.disabled = currentIndex <= 0;
    nextPlaceButton.disabled = currentIndex < 0 || currentIndex >= places.length - 1;
}

function navigatePlace(direction) {
    const currentIndex = places.findIndex(function (place) {
        return place.id === activePlaceId;
    });
    const nextPlace = places[currentIndex + direction];
    if (!nextPlace) {
        return;
    }

    const nextRecord = markerRecords.find(function (record) {
        return record.place.id === nextPlace.id;
    });
    if (!nextRecord) {
        return;
    }

    map.flyTo(nextPlace.coordinates, 19, { duration: 0.45 });
    selectPlace(nextPlace, nextRecord.marker);
}

function closePlaceCard() {
    if (activePlaceId) {
        const activeRecord = markerRecords.find(function (record) {
            return record.place.id === activePlaceId;
        });
        if (activeRecord) {
            activeRecord.marker.getElement().querySelector(".historic-marker").classList.remove("selected");
        }
    }

    activePlaceId = null;
    placeCard.hidden = true;
    updatePlaceNavigation();
}

function addPlaceMarker(place) {
    const markerIcon = L.divIcon({
        className: "",
        html: '<div class="historic-marker"><span>' + Number(place.number) + "</span></div>",
        iconSize: [32, 32],
        iconAnchor: [7, 28]
    });
    const marker = L.marker(place.coordinates, {
        icon: markerIcon,
        title: place.title,
        alt: place.title,
        keyboard: true
    }).addTo(map);

    marker.on("click", function () {
        if (isPickingBounds) {
            handleBoundsCorner(marker.getLatLng());
            return;
        }
        if (isPickingLocation) {
            const coordinates = marker.getLatLng();
            if (!squareBounds.contains(coordinates)) {
                pickHintMessage.textContent = "Оберіть точку в межах мапи.";
                return;
            }
            document.getElementById("editor-latitude").value = coordinates.lat.toFixed(6);
            document.getElementById("editor-longitude").value = coordinates.lng.toFixed(6);
            updateCoordinateValue();
            stopPickingLocation();
            setEditorStatus("Місце вибрано.", false);
            editorDialog.showModal();
            return;
        }
        selectPlace(place, marker);
    });
    markerRecords.push({ place: place, marker: marker });
    setPlaceMarkerColors(place, marker);
    return marker;
}

function removePlaceMarker(placeId) {
    const markerIndex = markerRecords.findIndex(function (record) {
        return record.place.id === placeId;
    });
    if (markerIndex !== -1) {
        map.removeLayer(markerRecords[markerIndex].marker);
        markerRecords.splice(markerIndex, 1);
    }
    updatePlaceNavigation();
}

function nextPlaceNumber() {
    let highestNumber = 0;
    places.forEach(function (place) {
        highestNumber = Math.max(highestNumber, Number(place.number) || 0);
    });
    return String(highestNumber + 1).padStart(2, "0");
}

function renderPlacesList() {
    customPlaceList.replaceChildren();

    if (places.length === 0) {
        const emptyItem = document.createElement("li");
        emptyItem.className = "saved-place-empty";
        emptyItem.textContent = "Поки що точок не додано.";
        customPlaceList.appendChild(emptyItem);
        return;
    }

    places.forEach(function (place) {
        const item = document.createElement("li");
        item.className = "saved-place-item";

        const details = document.createElement("span");
        details.textContent = place.number + " · " + place.title;

        const actions = document.createElement("span");
        actions.className = "saved-place-actions";

        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.className = "saved-place-edit";
        editButton.dataset.editPlace = place.id;
        editButton.textContent = "Редагувати";

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "saved-place-remove";
        deleteButton.dataset.deletePlace = place.id;
        deleteButton.textContent = "Видалити";

        actions.append(editButton, deleteButton);
        item.append(details, actions);
        customPlaceList.appendChild(item);
    });
}

async function saveAppData(nextData) {
    if (isStaticHosting) {
        localStorage.setItem(staticDataKey, JSON.stringify(nextData));
        return;
    }

    const response = await fetch(dataUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextData, null, 2)
    });
    if (!response.ok) {
        const body = await response.text();
        let details = body;
        try {
            const result = JSON.parse(body);
            details = result.error || body;
        } catch (error) {
            details = body;
        }
        throw new Error("HTTP " + response.status + (details ? ": " + details : ""));
    }
}

async function savePlaces(nextPlaces) {
    try {
        await saveAppData(createAppData(nextPlaces, mapBounds));
        return true;
    } catch (error) {
        console.error("Could not save places data.", error);
        const message = error instanceof Error ? error.message : String(error);
        setEditorStatus("Не вдалося зберегти зміни: " + message, true);
        return false;
    }
}

function updateCoordinateValue() {
    const latitude = Number(document.getElementById("editor-latitude").value);
    const longitude = Number(document.getElementById("editor-longitude").value);
    if (Number.isFinite(latitude) && Number.isFinite(longitude) &&
        document.getElementById("editor-latitude").value !== "" &&
        document.getElementById("editor-longitude").value !== "") {
        coordinateValue.textContent = latitude.toFixed(6) + ", " + longitude.toFixed(6);
    } else {
        coordinateValue.textContent = "Місце ще не вибрано";
    }
}

function resetEditor() {
    editorForm.reset();
    editingPlaceId = null;
    editorTitle.textContent = "Додати точку";
    editorSubmit.textContent = "Додати точку";
    document.getElementById("editor-marker-active-color-field").hidden =
        defaultPlaceAppearance.activeMode === "invert";
    coordinateValue.textContent = "Місце ще не вибрано";
    setEditorStatus("", false);
}

function editPlace(place) {
    resetEditor();
    const appearance = getPlaceAppearance(place);
    editingPlaceId = place.id;
    editorTitle.textContent = "Редагувати точку";
    editorSubmit.textContent = "Зберегти зміни";
    document.getElementById("editor-name").value = place.title;
    document.getElementById("editor-category").value = place.category;
    document.getElementById("editor-marker-color").value = appearance.markerColor;
    document.getElementById("editor-marker-active-mode").value = appearance.activeMode;
    document.getElementById("editor-marker-active-color").value = appearance.activeColor;
    document.getElementById("editor-marker-active-scale").value = appearance.activeScale;
    document.getElementById("editor-marker-active-color-field").hidden =
        appearance.activeMode === "invert";
    document.getElementById("editor-location").value = place.location;
    document.getElementById("editor-description").value = place.description;
    document.getElementById("editor-image").value = place.image;
    document.getElementById("editor-latitude").value = place.coordinates[0];
    document.getElementById("editor-longitude").value = place.coordinates[1];
    updateCoordinateValue();
    editorDialog.showModal();
}

async function deletePlace(placeId) {
    const placeIndex = places.findIndex(function (place) {
        return place.id === placeId;
    });
    if (placeIndex === -1) {
        return;
    }

    const nextPlaces = places.filter(function (place) {
        return place.id !== placeId;
    });
    if (!await savePlaces(nextPlaces)) {
        return;
    }

    places = nextPlaces;
    removePlaceMarker(placeId);
    if (activePlaceId === placeId) {
        closePlaceCard();
    }
    if (editingPlaceId === placeId) {
        resetEditor();
    }
    renderPlacesList();
    setEditorStatus(
        isStaticHosting ? "Точку видалено в цьому браузері." : "Точку видалено з places.json.",
        false
    );
}

async function saveMapBounds(event) {
    event.preventDefault();
    const nextBounds = {
        south: Number(document.getElementById("bounds-south").value),
        west: Number(document.getElementById("bounds-west").value),
        north: Number(document.getElementById("bounds-north").value),
        east: Number(document.getElementById("bounds-east").value)
    };

    if (!isValidBounds(nextBounds)) {
        setBoundsStatus("Перевірте межі: південь має бути нижче півночі, захід — західніше сходу.", true);
        return;
    }

    const nextArea = L.latLngBounds(
        [nextBounds.south, nextBounds.west],
        [nextBounds.north, nextBounds.east]
    );
    const outsidePlaces = places.filter(function (place) {
        return !nextArea.contains(place.coordinates);
    });
    if (outsidePlaces.length > 0) {
        const names = outsidePlaces.slice(0, 3).map(function (place) {
            return place.number + " — " + place.title;
        });
        const remainingCount = outsidePlaces.length - names.length;
        const remaining = remainingCount > 0 ? " та ще " + remainingCount : "";
        setBoundsStatus(
            "Не вдалося зберегти: нова область не охоплює точки " +
                names.join(", ") + remaining + ". Пересуньте ці точки або розширте межі.",
            true
        );
        return;
    }

    try {
        await saveAppData(createAppData(places, nextBounds));
        applyMapBounds(nextBounds, true);
        populateBoundsForm();
        clearBoundsPreview();
        setBoundsStatus(
            isStaticHosting ? "Межі збережено в цьому браузері." : "Межі збережено в places.json.",
            false
        );
    } catch (error) {
        console.error("Could not save map bounds.", error);
        setBoundsStatus(error instanceof Error ? error.message : String(error), true);
    }
}

function stopPickingLocation() {
    isPickingLocation = false;
    pickModeHint.hidden = true;
}

function stopPickingBounds() {
    isPickingBounds = false;
    firstBoundsCorner = null;
    map.off("mousemove", previewBoundsAtCursor);
    map.setMaxBounds(mapViewportBounds);
    pickModeHint.hidden = true;
}

function drawBoundsPreview(firstCorner, secondCorner) {
    if (!boundsPreviewLayer) {
        boundsPreviewLayer = L.layerGroup().addTo(map);
    }
    boundsPreviewLayer.clearLayers();

    if (secondCorner) {
        const previewBounds = L.latLngBounds(firstCorner, secondCorner);
        if (previewBounds.getSouth() < previewBounds.getNorth() &&
            previewBounds.getWest() < previewBounds.getEast()) {
            L.rectangle(previewBounds, {
                color: "#c4583e",
                weight: 2,
                dashArray: "7 5",
                fillOpacity: 0.08,
                interactive: false
            }).addTo(boundsPreviewLayer);
        }
    }

    [firstCorner, secondCorner].forEach(function (corner, index) {
        if (!corner) {
            return;
        }
        const icon = L.divIcon({
            className: "bounds-preview-icon",
            html: "<span>" + (index + 1) + "</span>",
            iconSize: [26, 26],
            iconAnchor: [13, 13]
        });
        L.marker(corner, {
            icon: icon,
            interactive: false,
            zIndexOffset: 2000
        }).addTo(boundsPreviewLayer);
    });
}

function previewBoundsAtCursor(event) {
    if (isPickingBounds && firstBoundsCorner) {
        drawBoundsPreview(firstBoundsCorner, event.latlng);
    }
}

function clearBoundsPreview() {
    if (boundsPreviewLayer) {
        map.removeLayer(boundsPreviewLayer);
        boundsPreviewLayer = null;
    }
}

function handleBoundsCorner(latlng) {
    if (!firstBoundsCorner) {
        firstBoundsCorner = latlng;
        drawBoundsPreview(firstBoundsCorner, null);
        map.on("mousemove", previewBoundsAtCursor);
        pickHintMessage.textContent = "Тепер виберіть протилежний кут межі.";
        return;
    }

    const firstCorner = firstBoundsCorner;
    const south = Math.min(firstCorner.lat, latlng.lat);
    const west = Math.min(firstCorner.lng, latlng.lng);
    const north = Math.max(firstCorner.lat, latlng.lat);
    const east = Math.max(firstCorner.lng, latlng.lng);
    const nextBounds = {
        south: Number(south.toFixed(6)),
        west: Number(west.toFixed(6)),
        north: Number(north.toFixed(6)),
        east: Number(east.toFixed(6))
    };
    if (!isValidBounds(nextBounds)) {
        pickHintMessage.textContent = "Виберіть два різні кути, що утворюють область.";
        return;
    }

    document.getElementById("bounds-south").value = nextBounds.south;
    document.getElementById("bounds-west").value = nextBounds.west;
    document.getElementById("bounds-north").value = nextBounds.north;
    document.getElementById("bounds-east").value = nextBounds.east;
    drawBoundsPreview(firstCorner, latlng);
    stopPickingBounds();
    document.getElementById("bounds-settings").open = true;
    setBoundsStatus("Два кути вибрано. Збережіть межі.", false);
    editorDialog.showModal();
}

function startBoundsPicking() {
    if (isPickingLocation) {
        stopPickingLocation();
    }
    editorDialog.close();
    closePlaceCard();
    clearBoundsPreview();
    firstBoundsCorner = null;
    isPickingBounds = true;
    map.setMaxBounds(mapSelectionBounds);
    pickHintMessage.textContent = "Натисніть на мапі перший кут області.";
    pickModeHint.hidden = false;
}

function cancelPickingLocation() {
    if (isPickingBounds) {
        stopPickingBounds();
        clearBoundsPreview();
        setBoundsStatus("Вибір меж скасовано.", false);
        editorDialog.showModal();
        return;
    }

    stopPickingLocation();
    setEditorStatus("Вибір місця скасовано.", false);
    editorDialog.showModal();
}

function openEditor() {
    if (mapPage.hidden) {
        window.location.hash = "#map";
        setPage("map");
    }
    renderPlacesList();
    editorDialog.showModal();
}

function showPageFromHash() {
    setPage(window.location.hash === "#about" ? "about" : "map");
}

map.on("click", function (event) {
    if (isPickingBounds) {
        handleBoundsCorner(event.latlng);
        return;
    }

    if (!isPickingLocation) {
        return;
    }

    if (!squareBounds.contains(event.latlng)) {
        pickHintMessage.textContent = "Оберіть точку в межах мапи.";
        return;
    }

    document.getElementById("editor-latitude").value = event.latlng.lat.toFixed(6);
    document.getElementById("editor-longitude").value = event.latlng.lng.toFixed(6);
    updateCoordinateValue();
    stopPickingLocation();
    setEditorStatus("Місце вибрано.", false);
    editorDialog.showModal();
});

document.getElementById("pick-location").addEventListener("click", function () {
    editorDialog.close();
    closePlaceCard();
    isPickingLocation = true;
    pickHintMessage.textContent = "Натисніть на мапу, щоб поставити точку.";
    pickModeHint.hidden = false;
});

document.getElementById("cancel-pick").addEventListener("click", cancelPickingLocation);
document.getElementById("pick-map-bounds").addEventListener("click", startBoundsPicking);
document.getElementById("close-editor").addEventListener("click", function () {
    editorDialog.close();
});
document.getElementById("new-place-button").addEventListener("click", resetEditor);
document.getElementById("close-place-card").addEventListener("click", closePlaceCard);
previousPlaceButton.addEventListener("click", function () {
    navigatePlace(-1);
});
nextPlaceButton.addEventListener("click", function () {
    navigatePlace(1);
});

document.getElementById("editor-latitude").addEventListener("input", updateCoordinateValue);
document.getElementById("editor-longitude").addEventListener("input", updateCoordinateValue);
document.getElementById("bounds-reset").addEventListener("click", function () {
    populateBoundsForm();
    clearBoundsPreview();
    setBoundsStatus("", false);
});
document.getElementById("download-app-data").addEventListener("click", function () {
    const data = JSON.stringify(createAppData(places, mapBounds), null, 2) + "\n";
    const downloadUrl = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = "places.json";
    link.click();
    window.setTimeout(function () {
        URL.revokeObjectURL(downloadUrl);
    }, 1000);
});
boundsForm.addEventListener("submit", saveMapBounds);
document.getElementById("editor-marker-active-mode").addEventListener("change", function () {
    document.getElementById("editor-marker-active-color-field").hidden = this.value === "invert";
});

editorForm.addEventListener("submit", async function (event) {
    event.preventDefault();

    const latitude = Number(document.getElementById("editor-latitude").value);
    const longitude = Number(document.getElementById("editor-longitude").value);
    const coordinates = [latitude, longitude];
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !squareBounds.contains(coordinates)) {
        setEditorStatus("Координати мають бути в межах мапи.", true);
        return;
    }

    const existingIndex = places.findIndex(function (place) {
        return place.id === editingPlaceId;
    });
    const existingPlace = existingIndex === -1 ? null : places[existingIndex];
    const place = {
        id: existingPlace ? existingPlace.id : "place-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
        number: existingPlace ? existingPlace.number : nextPlaceNumber(),
        title: document.getElementById("editor-name").value.trim(),
        category: document.getElementById("editor-category").value.trim(),
        markerColor: document.getElementById("editor-marker-color").value,
        activeMode: document.getElementById("editor-marker-active-mode").value,
        activeColor: document.getElementById("editor-marker-active-color").value,
        activeScale: Number(document.getElementById("editor-marker-active-scale").value),
        location: document.getElementById("editor-location").value.trim(),
        description: document.getElementById("editor-description").value.trim(),
        image: document.getElementById("editor-image").value.trim(),
        coordinates: coordinates
    };

    if (!place.title || !place.category || !place.location || !place.description) {
        setEditorStatus("Заповніть назву, категорію, адресу й опис.", true);
        return;
    }

    const nextPlaces = places.slice();
    if (existingIndex === -1) {
        nextPlaces.push(place);
    } else {
        nextPlaces[existingIndex] = place;
    }
    if (!await savePlaces(nextPlaces)) {
        return;
    }

    const wasActive = activePlaceId === place.id;
    places = nextPlaces;
    removePlaceMarker(place.id);
    const marker = addPlaceMarker(place);
    if (wasActive) {
        selectPlace(place, marker);
    } else {
        updatePlaceNavigation();
    }
    renderPlacesList();
    resetEditor();
    const action = existingPlace ? "Зміни збережено" : "Точку додано";
    setEditorStatus(
        isStaticHosting ? action + " у цьому браузері." : action + " до places.json.",
        false
    );
});

customPlaceList.addEventListener("click", function (event) {
    const button = event.target.closest("button");
    if (!button) {
        return;
    }

    if (button.dataset.editPlace) {
        const place = places.find(function (item) {
            return item.id === button.dataset.editPlace;
        });
        if (place) {
            editPlace(place);
        }
    } else if (button.dataset.deletePlace) {
        deletePlace(button.dataset.deletePlace);
    }
});

document.getElementById("reset-map").addEventListener("click", function () {
    map.flyTo(squareCenter, mapFitZoom, { duration: 0.6 });
});

document.getElementById("theme").addEventListener("click", function () {
    const isDark = document.body.classList.toggle("dark-theme");
    this.setAttribute("aria-label", isDark ? "Увімкнути світлу тему" : "Увімкнути темну тему");
    document.querySelector(".theme-label").textContent = isDark ? "Темна" : "Світла";
    document.querySelector(".theme-icon").textContent = isDark ? "☼" : "◐";
});

window.addEventListener("hashchange", showPageFromHash);
showPageFromHash();

document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && (isPickingLocation || isPickingBounds)) {
        cancelPickingLocation();
        return;
    }

    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        if (!editorDialog.open) {
            openEditor();
        }
    }
});

const topBar = document.getElementById("top-bar");
const collapseButton = document.getElementById("collapse");
collapseButton.addEventListener("click", function () {
    const isCollapsed = topBar.classList.toggle("is-collapsed");
    const label = isCollapsed ? "Показати верхню панель" : "Згорнути верхню панель";
    collapseButton.setAttribute("aria-expanded", String(!isCollapsed));
    collapseButton.setAttribute("aria-label", label);
    collapseButton.setAttribute("title", label);
    collapseButton.querySelector("span").textContent = isCollapsed ? "V" : "Ʌ";
    if (!mapPage.hidden) {
        window.requestAnimationFrame(function () {
            map.invalidateSize();
        });
    }
});

loadAppData()
    .catch(function (error) {
        console.error("Could not load places.json.", error);
        mapDataStatus.textContent = "Не вдалося завантажити places.json: " + error.message;
        mapDataStatus.hidden = false;
        setBoundsStatus(error.message, true);
    });
