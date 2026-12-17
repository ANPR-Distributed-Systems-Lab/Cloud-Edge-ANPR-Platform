package com.anpr.operations.api.detections;

import com.anpr.operations.api.generated.model.DetectionPage;
import com.anpr.operations.api.generated.model.DetectionResponse;
import com.anpr.operations.api.generated.model.FrequentPlate;
import com.anpr.operations.api.generated.model.FrequentPlatePage;
import com.anpr.operations.api.generated.model.GeoPoint;
import com.anpr.operations.api.generated.model.PageMeta;
import com.anpr.operations.api.generated.model.PlateSuggestion;
import com.anpr.operations.api.generated.model.PlateSuggestionList;
import com.anpr.operations.internal.detections.model.Detection;
import com.anpr.operations.internal.detections.model.DetectionWithAlert;
import com.anpr.operations.internal.detections.model.ImagePoint;
import com.anpr.operations.internal.detections.model.PlateFrequency;
import com.anpr.operations.internal.detections.repository.PlateSuggestionRow;
import com.anpr.operations.shared.storage.ImageUrlSigner;
import org.locationtech.jts.geom.Point;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.Named;
import org.mapstruct.ReportingPolicy;
import org.springframework.data.domain.Page;

import java.util.List;

@Mapper(componentModel = "spring", uses = ImageUrlSigner.class, unmappedTargetPolicy = ReportingPolicy.ERROR)
public interface DetectionApiMapper {
    String WITHOUT_IMAGE_URL = "withoutImageUrl";

    @Mapping(target = "imageUrl", source = "imageKey", qualifiedByName = "imageUrl")
    @Mapping(target = "alertId", ignore = true)
    @Mapping(target = "corners", expression = "java(toImagePoints(detection.cornerPoints()))")
    DetectionResponse toResponse(Detection detection);

    // The generated model has the same name as the domain record, so it is written out in full.
    List<com.anpr.operations.api.generated.model.ImagePoint> toImagePoints(List<ImagePoint> points);

    default DetectionResponse toResponseWithAlert(DetectionWithAlert found) {
        return toResponse(found.detection()).alertId(found.alertId());
    }

    /** View 2 maps up to 5000 detections, and the details window signs a fresh URL for the one it opens. */
    @Named(WITHOUT_IMAGE_URL)
    @Mapping(target = "imageUrl", ignore = true)
    @Mapping(target = "alertId", ignore = true)
    @Mapping(target = "corners", expression = "java(toImagePoints(detection.cornerPoints()))")
    DetectionResponse toResponseWithoutImageUrl(Detection detection);

    @Named(WITHOUT_IMAGE_URL)
    default DetectionResponse toResponseWithAlertWithoutImageUrl(DetectionWithAlert found) {
        return toResponseWithoutImageUrl(found.detection()).alertId(found.alertId());
    }

    default DetectionPage toPage(Page<DetectionWithAlert> page){
        return new DetectionPage()
                .items(page.map(this::toResponseWithAlert).getContent())
                .page(new PageMeta()
                        .page(page.getNumber())
                        .size(page.getSize())
                        .totalElements(page.getTotalElements())
                        .totalPages(page.getTotalPages()));
    }

    /** JTS keeps x = longitude and y = latitude. */
    default GeoPoint toGeoPoint(Point point) {
        return new GeoPoint(point.getY(), point.getX());
    }

    PlateSuggestion toSuggestion(PlateSuggestionRow row);

    default PlateSuggestionList toSuggestions(List<PlateSuggestionRow> rows){
        return new PlateSuggestionList().items(rows.stream().map(this::toSuggestion).toList());
    }

    FrequentPlate toFrequentPlate(PlateFrequency plate);

    default FrequentPlatePage toFrequentPage(Page<PlateFrequency> page) {
        return new FrequentPlatePage()
                .items(page.map(this::toFrequentPlate).getContent())
                .page(new PageMeta()
                        .page(page.getNumber())
                        .size(page.getSize())
                        .totalElements(page.getTotalElements())
                        .totalPages(page.getTotalPages()));
    }


}
