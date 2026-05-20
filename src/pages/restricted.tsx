import React from "react";

const Restricted: React.FC = () => {
  return (
    <div>
      <h2>Restricted Area</h2>
      <iframe
        title="grafana iframe"
        src={process.env.REACT_APP_DASHBOARD_URL}
        width="100%"
        height="800"
      ></iframe>
    </div>
  );
};

export default Restricted;
