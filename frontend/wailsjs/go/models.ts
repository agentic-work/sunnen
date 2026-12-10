export namespace main {
	
	export class AppInfoDTO {
	    version: string;
	    build: string;
	    geocoderProvider: string;
	    go: string;
	    imageryProvider: string;
	    imageryKey: string;
	
	    static createFrom(source: any = {}) {
	        return new AppInfoDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.build = source["build"];
	        this.geocoderProvider = source["geocoderProvider"];
	        this.go = source["go"];
	        this.imageryProvider = source["imageryProvider"];
	        this.imageryKey = source["imageryKey"];
	    }
	}
	export class DayDTO {
	    dateISO: string;
	    timeZone: string;
	    solarNoon: number;
	    sunrise: number;
	    sunset: number;
	    civilDawn: number;
	    civilDusk: number;
	    nauticalDawn: number;
	    nauticalDusk: number;
	    astroDawn: number;
	    astroDusk: number;
	    goldenAmEnd: number;
	    goldenPmStart: number;
	    dayLengthSec: number;
	    noonElevation: number;
	    noonAzimuth: number;
	    polarDay: boolean;
	    polarNight: boolean;
	
	    static createFrom(source: any = {}) {
	        return new DayDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dateISO = source["dateISO"];
	        this.timeZone = source["timeZone"];
	        this.solarNoon = source["solarNoon"];
	        this.sunrise = source["sunrise"];
	        this.sunset = source["sunset"];
	        this.civilDawn = source["civilDawn"];
	        this.civilDusk = source["civilDusk"];
	        this.nauticalDawn = source["nauticalDawn"];
	        this.nauticalDusk = source["nauticalDusk"];
	        this.astroDawn = source["astroDawn"];
	        this.astroDusk = source["astroDusk"];
	        this.goldenAmEnd = source["goldenAmEnd"];
	        this.goldenPmStart = source["goldenPmStart"];
	        this.dayLengthSec = source["dayLengthSec"];
	        this.noonElevation = source["noonElevation"];
	        this.noonAzimuth = source["noonAzimuth"];
	        this.polarDay = source["polarDay"];
	        this.polarNight = source["polarNight"];
	    }
	}
	export class DaySummaryDTO {
	    dateISO: string;
	    sunrise: number;
	    sunset: number;
	    solarNoon: number;
	    dayLengthSec: number;
	    noonElevation: number;
	    polarDay: boolean;
	    polarNight: boolean;
	
	    static createFrom(source: any = {}) {
	        return new DaySummaryDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dateISO = source["dateISO"];
	        this.sunrise = source["sunrise"];
	        this.sunset = source["sunset"];
	        this.solarNoon = source["solarNoon"];
	        this.dayLengthSec = source["dayLengthSec"];
	        this.noonElevation = source["noonElevation"];
	        this.polarDay = source["polarDay"];
	        this.polarNight = source["polarNight"];
	    }
	}
	export class FetchDTO {
	    status: number;
	    body: string;
	
	    static createFrom(source: any = {}) {
	        return new FetchDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.status = source["status"];
	        this.body = source["body"];
	    }
	}
	export class KeyTestDTO {
	    ok: boolean;
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new KeyTestDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.message = source["message"];
	    }
	}
	export class PlaceDTO {
	    name: string;
	    displayName: string;
	    lat: number;
	    lon: number;
	    kind: string;
	    country: string;
	    bbox: number[];
	    timeZone: string;
	
	    static createFrom(source: any = {}) {
	        return new PlaceDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.displayName = source["displayName"];
	        this.lat = source["lat"];
	        this.lon = source["lon"];
	        this.kind = source["kind"];
	        this.country = source["country"];
	        this.bbox = source["bbox"];
	        this.timeZone = source["timeZone"];
	    }
	}
	export class SampleDTO {
	    unixMs: number;
	    azimuth: number;
	    elevation: number;
	
	    static createFrom(source: any = {}) {
	        return new SampleDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.unixMs = source["unixMs"];
	        this.azimuth = source["azimuth"];
	        this.elevation = source["elevation"];
	    }
	}
	export class SourceKeyDTO {
	    id: string;
	    hasKey: boolean;
	    from: string;
	    env: string;
	    storeOk: boolean;
	
	    static createFrom(source: any = {}) {
	        return new SourceKeyDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.hasKey = source["hasKey"];
	        this.from = source["from"];
	        this.env = source["env"];
	        this.storeOk = source["storeOk"];
	    }
	}
	export class SunDTO {
	    unixMs: number;
	    azimuth: number;
	    elevation: number;
	    geometricElevation: number;
	    declination: number;
	    equationOfTime: number;
	    hourAngle: number;
	    subsolarLat: number;
	    subsolarLon: number;
	    distanceAU: number;
	    obliquity: number;
	
	    static createFrom(source: any = {}) {
	        return new SunDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.unixMs = source["unixMs"];
	        this.azimuth = source["azimuth"];
	        this.elevation = source["elevation"];
	        this.geometricElevation = source["geometricElevation"];
	        this.declination = source["declination"];
	        this.equationOfTime = source["equationOfTime"];
	        this.hourAngle = source["hourAngle"];
	        this.subsolarLat = source["subsolarLat"];
	        this.subsolarLon = source["subsolarLon"];
	        this.distanceAU = source["distanceAU"];
	        this.obliquity = source["obliquity"];
	    }
	}
	export class TimeZoneDTO {
	    name: string;
	    offsetMinutes: number;
	    abbrev: string;
	
	    static createFrom(source: any = {}) {
	        return new TimeZoneDTO(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.offsetMinutes = source["offsetMinutes"];
	        this.abbrev = source["abbrev"];
	    }
	}

}

