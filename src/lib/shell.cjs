exports.quote = value => "\'" + String(value).replaceAll("\'", "\'\\\'\'") + "\'";
exports.quoteFish = value => "'" + String(value).replace(/[\\']/g, char => '\\' + char) + "'";
